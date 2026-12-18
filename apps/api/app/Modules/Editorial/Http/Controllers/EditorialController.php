<?php
declare(strict_types=1);

namespace App\Modules\Editorial\Http\Controllers;

use App\Modules\Editorial\Services\EditorialService;
use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Media\Support\MediaVisibilityScope;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Support\TimestampFormatter;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Authenticated operator/admin editorial listing, single-item refresh, and CAS mutations.
 * Returns private operational attribution (sender name, operator, private filename, timestamps)
 * strictly on authenticated admin routes — never leaked to public projections.
 */
class EditorialController
{
    public function __construct(
        private readonly EditorialService $editorial,
        private readonly ProjectionBuilder $projections,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $tab = (string) $request->query('tab', 'all');
        $kind = (string) $request->query('type', 'all');
        $source = (string) $request->query('source', 'all');
        $q = trim((string) $request->query('q', ''));
        if (strlen($q) > 80) {
            $q = mb_substr($q, 0, 80);
        }
        $limit = max(1, min(100, (int) $request->query('limit', 48)));
        $cursorId = max(0, (int) $request->query('cursor_id', 0));
        $sinceId = max(0, (int) $request->query('since_id', 0));

        $query = $this->baseQuery($event->id);

        if ($kind !== 'all' && in_array($kind, ['image', 'video'], true)) {
            $query->where('media.media_type', $kind);
        }

        if ($source !== 'all' && in_array($source, ['whatsapp', 'manual'], true)) {
            $query->where('media_sources.kind', $source);
        }

        if ($tab === 'published') {
            MediaVisibilityScope::applyPublicVisible($query, $event->id)->where('media_editorial.featured', false);
        } elseif ($tab === 'featured') {
            MediaVisibilityScope::applyPublicVisible($query, $event->id)
                ->where('media_editorial.featured', true);
        } elseif ($tab === 'hidden') {
            $query->where('media_editorial.hidden', true);
        } elseif ($tab === 'processing') {
            $query->whereIn('media.processing_status', ['received', 'downloading', 'queued', 'processing', 'retrying']);
        } elseif ($tab === 'failed') {
            $query->where(function ($sub): void {
                $sub->where('media.processing_status', 'failed')
                    ->orWhere('media.safety_status', 'quarantined');
            });
        } elseif ($tab === 'pending') {
            $query->where(function ($sub): void {
                $sub->where('media.safety_status', '!=', 'approved')
                    ->orWhere('media.processing_status', '!=', 'ready');
            });
        }

        if ($q !== '') {
            $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $q);
            $pattern = '%'.$escaped.'%';
            $query->where(function ($sub) use ($pattern): void {
                $sub->where('inbox_messages.sender_name', 'ilike', $pattern)
                    ->orWhere('upload_files.original_name_private', 'ilike', $pattern)
                    ->orWhere('upload_actors.name', 'ilike', $pattern)
                    ->orWhere('upload_actors.username', 'ilike', $pattern)
                    ->orWhere('media.public_id', 'ilike', $pattern);
            });
        }

        if ($cursorId > 0) {
            $query->where('media.id', '<', $cursorId);
        }
        if ($sinceId > 0) {
            $query->where('media.id', '>', $sinceId);
        }

        $rows = $query
            ->orderByDesc('media.id')
            ->limit($limit + 1)
            ->get();

        $hasMore = $rows->count() > $limit;
        $slice = $hasMore ? $rows->slice(0, $limit)->values() : $rows;
        $items = $this->hydrateAdminItems($slice);

        return response()->json([
            'items' => $items,
            'deleted_ids' => DB::table('media')
                ->where('event_id', $event->id)
                ->whereNotNull('deleted_at')
                ->orderByDesc('deleted_at')
                ->limit(500)
                ->pluck('public_id')
                ->all(),
            'has_more' => $hasMore,
            'next_cursor_id' => $hasMore && $slice->isNotEmpty() ? (int) $slice->last()->id : null,
            'latest_id' => $slice->isNotEmpty() ? (int) $slice->first()->id : null,
            'server_time' => now()->toIso8601String(),
        ]);
    }

    public function show(Request $request, string $publicId): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $row = $this->baseQuery($event->id)
            ->where('media.public_id', $publicId)
            ->first();

        if ($row === null) {
            return response()->json(['error' => 'media_not_found'], 404);
        }

        $items = $this->hydrateAdminItems(collect([$row]));

        return response()->json([
            'item' => $items[0],
            'server_time' => now()->toIso8601String(),
        ]);
    }

    public function destroy(Request $request, string $publicId): JsonResponse
    {
        $request->validate([
            'confirm' => ['required', 'accepted'],
            'expected_revision' => ['required', 'integer', 'min:0'],
        ]);
        return $this->action($request, $publicId, 'delete');
    }

    public function action(Request $request, string $publicId, string $action): JsonResponse
    {
        if ($action === 'delete' && $request->user()?->role !== 'admin') {
            return response()->json(['error' => 'forbidden'], 403);
        }

        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $operationId = (string) ($request->header('Idempotency-Key')
            ?: $request->input('operation_id')
            ?: Str::uuid()->toString());
        $expectedRevision = $request->has('expected_revision') && $request->input('expected_revision') !== null
            ? (int) $request->input('expected_revision')
            : null;

        try {
            $result = $this->editorial->mutate(
                $event->id,
                $publicId,
                (int) $request->user()->id,
                $operationId,
                $action,
                $expectedRevision,
            );

            return response()->json($result);
        } catch (RuntimeException $e) {
            $code = (int) $e->getCode();
            if ($code < 400 || $code > 599) {
                $code = 422;
            }
            $msg = $e->getMessage();
            $body = ['error' => $msg];
            if ($code === 409 && str_starts_with($msg, 'revision_conflict:')) {
                $body['error'] = 'revision_conflict';
                $body['current_revision'] = (int) substr($msg, strlen('revision_conflict:'));
            }

            return response()->json($body, $code);
        }
    }

    /**
     * Bulk moderation action (up to 50 items per request).
     * Delegates item-by-item to EditorialService::mutate() with deterministic per-item
     * operation_id so idempotency, editorial_audit, change_log, and outbox remain 100% consistent.
     */
    public function bulkAction(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'media_ids' => ['required', 'array', 'min:1', 'max:50'],
            'media_ids.*' => ['required', 'string', 'max:40'],
            'action' => ['required', 'in:hide,restore,feature,unfeature'],
            'operation_id' => ['nullable', 'string', 'max:80'],
        ]);

        $batchOpId = (string) ($request->header('Idempotency-Key')
            ?: ($data['operation_id'] ?? Str::uuid()->toString()));
        $actorId = (int) $request->user()->id;
        $action = (string) $data['action'];
        $uniqueIds = array_values(array_unique(array_map('strval', $data['media_ids'])));

        $succeeded = [];
        $failed = [];
        foreach ($uniqueIds as $publicId) {
            $itemOpId = substr($batchOpId, 0, 75).':'.$publicId;
            try {
                $succeeded[] = $this->editorial->mutate(
                    $event->id,
                    $publicId,
                    $actorId,
                    $itemOpId,
                    $action,
                    null,
                );
            } catch (RuntimeException $e) {
                $code = (int) $e->getCode();
                if ($code < 400 || $code > 599) {
                    $code = 422;
                }
                $failed[] = [
                    'media_id' => $publicId,
                    'error' => $e->getMessage(),
                    'status' => $code,
                ];
            }
        }

        return response()->json([
            'ok' => $failed === [],
            'action' => $action,
            'succeeded' => $succeeded,
            'failed' => $failed,
        ]);
    }

    private function baseQuery(int $eventId)
    {
        return DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->join('media_sources', 'media_sources.id', '=', 'media.source_id')
            ->leftJoin('inbox_messages', 'inbox_messages.id', '=', 'media_sources.whatsapp_inbox_id')
            ->leftJoin('upload_files', 'upload_files.id', '=', 'media_sources.upload_file_id')
            ->leftJoin('users as upload_actors', 'upload_actors.id', '=', 'upload_files.actor_id')
            ->where('media.event_id', $eventId)
            ->whereNull('media.deleted_at')
            ->select([
                'media.id',
                'media.public_id',
                'media.media_type',
                'media.mime',
                'media.width',
                'media.height',
                'media.duration_ms',
                'media.captured_at',
                'media.bytes',
                'media.processing_status',
                'media.safety_status',
                'media.published_sequence',
                'media.public_version',
                'media.active_generation',
                'media.first_published_at',
                'media.error_code',
                'media.created_at',
                'media_sources.kind as source_kind',
                'media_sources.whatsapp_inbox_id',
                'inbox_messages.sender_name as wa_sender_name',
                'inbox_messages.from_me as wa_from_me',
                'inbox_messages.participant as wa_participant',
                'inbox_messages.sender_alt as wa_sender_alt',
                'inbox_messages.group_id as wa_group_id',
                'inbox_messages.provider_sent_at as wa_sent_at',
                'inbox_messages.received_at as wa_received_at',
                'upload_files.original_name_private as manual_filename',
                'upload_files.finalized_at as manual_received_at',
                'upload_actors.name as manual_actor_name',
                'upload_actors.username as manual_actor_username',
                'media_editorial.hidden',
                'media_editorial.featured',
                'media_editorial.feature_sequence',
                'media_editorial.revision as editorial_revision',
            ]);
    }

    /**
     * @param Collection<int, object> $slice
     * @return array<int, array<string, mixed>>
     */
    private function hydrateAdminItems(Collection $slice): array
    {
        if ($slice->isEmpty()) {
            return [];
        }

        $projected = $this->projections->buildMany($slice);

        $waInboxIds = $slice
            ->pluck('whatsapp_inbox_id')
            ->filter()
            ->map(static fn ($v) => (int) $v)
            ->values()
            ->all();
        $waIntents = [];
        if ($waInboxIds !== []) {
            $intentRows = DB::table('reaction_intents')
                ->whereIn('inbox_id', $waInboxIds)
                ->orderByDesc('id')
                ->get(['inbox_id', 'state', 'emoji', 'kind']);
            foreach ($intentRows as $ir) {
                $iid = (int) $ir->inbox_id;
                if (!isset($waIntents[$iid])) {
                    $waIntents[$iid] = $ir;
                }
            }
        }

        $items = [];
        foreach ($slice as $idx => $row) {
            $inboxId = $row->whatsapp_inbox_id !== null ? (int) $row->whatsapp_inbox_id : null;
            $intent = $inboxId !== null ? ($waIntents[$inboxId] ?? null) : null;
            $isWa = (string) $row->source_kind === 'whatsapp';
            $isFromMe = $isWa && (bool) ($row->wa_from_me ?? false);

            $operatorName = is_string($row->manual_actor_name) && trim($row->manual_actor_name) !== ''
                ? trim($row->manual_actor_name)
                : null;
            $operatorUsername = is_string($row->manual_actor_username) && trim($row->manual_actor_username) !== ''
                ? trim($row->manual_actor_username)
                : null;

            $senderName = $isWa
                ? (is_string($row->wa_sender_name) && trim($row->wa_sender_name) !== '' ? trim($row->wa_sender_name) : null)
                : ($operatorName ?? $operatorUsername);

            $senderRole = $isWa
                ? ($isFromMe ? 'own_account' : 'participant')
                : 'operator';

            // Safe masked last-4 tag for unnamed WhatsApp participants ONLY in authenticated admin view (never full JID/phone)
            $senderTag = null;
            if ($isWa && !$isFromMe) {
                $rawId = (is_string($row->wa_sender_alt) && $row->wa_sender_alt !== '')
                    ? $row->wa_sender_alt
                    : (is_string($row->wa_participant) ? $row->wa_participant : '');
                $digits = preg_replace('/\D+/', '', explode('@', $rawId)[0] ?? '');
                if (is_string($digits) && strlen($digits) >= 4) {
                    $senderTag = '••'.substr($digits, -4);
                }
            }

            $receivedRaw = $isWa
                ? ($row->wa_received_at ?? $row->created_at)
                : ($row->manual_received_at ?? $row->created_at);

            $items[] = array_merge($projected[$idx], [
                'cursorId' => (int) $row->id,
                'sourceKind' => (string) $row->source_kind,
                'senderRole' => $senderRole,
                'senderName' => $senderName,
                'senderTag' => $senderTag,
                'senderFromMe' => $isFromMe,
                'groupContext' => $isWa && !empty($row->wa_group_id) ? 'Grupo autorizado' : null,
                'operatorName' => !$isWa ? $operatorName : null,
                'operatorUsername' => !$isWa ? $operatorUsername : null,
                'originalFilename' => !$isWa && is_string($row->manual_filename) ? $row->manual_filename : null,
                'whatsappInboxId' => $inboxId,
                'reactionState' => $intent ? (string) $intent->state : null,
                'reactionEmoji' => $intent?->emoji,
                'processingStatus' => (string) $row->processing_status,
                'safetyStatus' => (string) $row->safety_status,
                'editorialRevision' => (int) $row->editorial_revision,
                'errorCode' => $row->error_code,
                'createdAt' => TimestampFormatter::toIso8601($row->created_at),
                'timestamps' => [
                    'capturedAt' => TimestampFormatter::toIso8601($row->captured_at),
                    'sentAt' => $isWa ? TimestampFormatter::toIso8601($row->wa_sent_at) : null,
                    'receivedAt' => TimestampFormatter::toIso8601($receivedRaw),
                    'publishedAt' => TimestampFormatter::toIso8601($row->first_published_at),
                ],
            ]);
        }

        return $items;
    }
}

