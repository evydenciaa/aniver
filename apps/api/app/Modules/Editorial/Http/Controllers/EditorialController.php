<?php
declare(strict_types=1);

namespace App\Modules\Editorial\Http\Controllers;

use App\Modules\Editorial\Services\EditorialService;
use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Operations\Models\Event;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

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
        $limit = max(1, min(100, (int) $request->query('limit', 40)));
        $cursorId = (int) $request->query('cursor_id', 0);

        $query = DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->join('media_sources', 'media_sources.id', '=', 'media.source_id')
            ->where('media.event_id', $event->id);

        if ($kind !== 'all' && in_array($kind, ['image', 'video'], true)) {
            $query->where('media.media_type', $kind);
        }

        if ($tab === 'featured') {
            $query->where('media_editorial.featured', true)->where('media_editorial.hidden', false);
        } elseif ($tab === 'hidden') {
            $query->where('media_editorial.hidden', true);
        } elseif ($tab === 'processing') {
            $query->whereIn('media.processing_status', ['received', 'downloading', 'queued', 'processing', 'retrying']);
        } elseif ($tab === 'failed') {
            $query->where(function ($q): void {
                $q->where('media.processing_status', 'failed')
                    ->orWhere('media.safety_status', 'quarantined');
            });
        } elseif ($tab === 'pending') {
            $query->where(function ($q): void {
                $q->where('media.safety_status', '!=', 'approved')
                    ->orWhere('media.processing_status', '!=', 'ready');
            });
        }

        if ($cursorId > 0) {
            $query->where('media.id', '<', $cursorId);
        }

        $rows = $query
            ->orderByDesc('media.id')
            ->limit($limit + 1)
            ->select([
                'media.id',
                'media.public_id',
                'media.media_type',
                'media.mime',
                'media.width',
                'media.height',
                'media.duration_ms',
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
                'media_editorial.hidden',
                'media_editorial.featured',
                'media_editorial.feature_sequence',
                'media_editorial.revision as editorial_revision',
            ])
            ->get();

        $hasMore = $rows->count() > $limit;
        $slice = $hasMore ? $rows->slice(0, $limit)->values() : $rows;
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
            $items[] = array_merge($projected[$idx], [
                'sourceKind' => (string) $row->source_kind,
                'whatsappInboxId' => $inboxId,
                'reactionState' => $intent ? (string) $intent->state : null,
                'reactionEmoji' => $intent?->emoji,
                'processingStatus' => (string) $row->processing_status,
                'safetyStatus' => (string) $row->safety_status,
                'editorialRevision' => (int) $row->editorial_revision,
                'errorCode' => $row->error_code,
                'createdAt' => (string) $row->created_at,
            ]);
        }

        return response()->json([
            'items' => $items,
            'has_more' => $hasMore,
            'next_cursor_id' => $hasMore && $slice->isNotEmpty() ? (int) $slice->last()->id : null,
        ]);
    }

    public function action(Request $request, string $publicId, string $action): JsonResponse
    {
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

            return response()->json(['error' => $e->getMessage()], $code);
        }
    }
}
