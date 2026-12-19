<?php
declare(strict_types=1);

namespace App\Modules\Presentations\Services;

use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Media\Support\MediaVisibilityScope;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\EventCacheService;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Operations\Support\TimestampFormatter;
use App\Modules\Presentations\Support\PresentationTextParser;
use App\Modules\Publication\Jobs\DispatchOutboxJob;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/**
 * Unified transactional service for interactive wall presentations (text_notice & image_caption).
 *
 * Invariants:
 * - PostgreSQL is the single source of truth; Reverb carries only lightweight revision signals (ZERO text/PII).
 * - Strict lock ordering: event_counters -> media -> media_editorial -> wall_presentations.
 * - Image+caption presentations become eligible ONLY after media is processed, approved, and published.
 * - Hiding, rejecting, failing, or deleting a photo automatically cancels active presentations referencing it.
 * - Paired official TVs confirm started/completed idempotently via playback_id; unpaired browsers cannot mutate state.
 */
class PresentationService
{
    public const VALID_STYLES = ['royal_gold', 'navy_velvet', 'wine_gala'];
    public const VALID_MODES = ['next_transition', 'show_now'];
    public const VALID_STATES = ['waiting_media', 'queued', 'displaying', 'completed', 'interrupted', 'expired', 'cancelled'];
    public const TERMINAL_STATES = ['completed', 'interrupted', 'expired', 'cancelled'];
    public const ALLOWED_INTERRUPT_REASONS = [
        'tv_reloaded_mid_playback',
        'operator_preempted',
        'operator_skipped',
        'browser_closed',
        'media_unavailable',
        'playback_failed',
        'playback_interrupted',
        'playback_interrupted_timeout',
        'expired_during_display',
    ];

    public function __construct(
        private readonly ProjectionBuilder $projections,
        private readonly EventCacheService $eventCache,
        private readonly AuditLogService $audit,
        private readonly SafeQueueDispatcher $dispatcher,
    ) {}

    /**
     * Create a queued text_notice presentation from an authorized own-account WhatsApp message.
     *
     * @return array{created:bool,deduplicated?:bool,error?:string,presentation?:array<string,mixed>}
     */
    public function createFromWhatsAppText(
        Event $event,
        int $inboxId,
        string $sourceMessageId,
        string $rawText,
    ): array {
        $settings = $event->presentationSettings();
        $parsed = PresentationTextParser::parse(
            $rawText,
            'text_notice',
            null,
            true,
            $settings['default_duration_seconds'],
        );

        if (!$parsed['ok']) {
            $this->audit->record('presentation', 'parse_rejected', 'warning', [
                'source' => 'whatsapp',
                'kind' => 'text_notice',
                'error' => $parsed['error'],
            ], (int) $event->id, inboxId: $inboxId);

            return ['created' => false, 'error' => $parsed['error']];
        }

        try {
            $res = DB::transaction(function () use ($event, $inboxId, $sourceMessageId, $parsed, $settings): array {
                $counter = DB::table('event_counters')
                    ->where('event_id', $event->id)
                    ->lockForUpdate()
                    ->first();

                if ($counter === null) {
                    throw new RuntimeException('missing_event_counters', 500);
                }

                $existing = DB::table('wall_presentations')
                    ->where('event_id', $event->id)
                    ->where('source', 'whatsapp')
                    ->where('source_message_id', $sourceMessageId)
                    ->first();

                if ($existing !== null) {
                    return ['deduplicated' => true, 'row' => $existing, 'outbox_id' => null];
                }

                $publicId = strtolower((string) Str::ulid());
                $nextRev = (int) ($counter->last_presentation_rev ?? 0) + 1;
                DB::table('event_counters')->where('event_id', $event->id)->update([
                    'last_presentation_rev' => $nextRev,
                    'updated_at' => now(),
                ]);

                $id = DB::table('wall_presentations')->insertGetId([
                    'public_id' => $publicId,
                    'event_id' => $event->id,
                    'kind' => 'text_notice',
                    'source' => 'whatsapp',
                    'visual_style' => 'royal_gold',
                    'display_mode' => 'next_transition',
                    'priority' => 0,
                    'inbox_message_id' => $inboxId,
                    'source_message_id' => $sourceMessageId,
                    'media_id' => null,
                    'media_public_id' => null,
                    'normalized_text' => $parsed['text'],
                    'duration_seconds' => $parsed['duration_seconds'],
                    'state' => 'queued',
                    'revision' => 1,
                    'actor_id' => null,
                    'operation_id' => null,
                    'expires_at' => now()->addMinutes($settings['default_ttl_minutes']),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $outboxId = $this->insertRevisionSignalOutbox((int) $event->id, $nextRev, 'enqueued', $publicId, false);
                $row = DB::table('wall_presentations')->where('id', $id)->first();

                return ['deduplicated' => false, 'row' => $row, 'outbox_id' => $outboxId, 'pres_rev' => $nextRev];
            }, 5);
        } catch (QueryException $e) {
            if ((string) $e->getCode() === '23505') {
                return ['created' => false, 'deduplicated' => true];
            }
            throw $e;
        }

        if (!empty($res['deduplicated'])) {
            return ['created' => false, 'deduplicated' => true];
        }

        $this->afterPresentationCommit((int) $event->id, (string) $event->slug, $res['outbox_id']);
        $this->audit->record('presentation', 'created', 'info', [
            'source' => 'whatsapp',
            'kind' => 'text_notice',
            'presentation_id' => $res['row']->public_id,
            'duration_seconds' => (int) $res['row']->duration_seconds,
            'char_count' => $parsed['char_count'],
            'prefix_used' => $parsed['prefix_used'],
            'pres_rev' => $res['pres_rev'] ?? null,
        ], (int) $event->id, inboxId: $inboxId);

        return ['created' => true, 'presentation' => $this->formatAdminRow($res['row'])];
    }

    /**
     * Create a waiting_media image_caption presentation inside the caller's webhook ingest transaction.
     * Becomes publicly queued ONLY after the referenced image is processed, approved, and published.
     *
     * @return array{created:bool,error?:string,presentation_id?:string,duration_seconds?:int}
     */
    public function createWaitingFromWhatsAppImageCaptionInTx(
        int $eventId,
        int $inboxId,
        int $mediaId,
        string $mediaPublicId,
        string $sourceMessageId,
        string $rawCaption,
        int $defaultDuration = PresentationTextParser::DEFAULT_DURATION_SECONDS,
        int $ttlMinutes = 30,
    ): array {
        $parsed = PresentationTextParser::parse($rawCaption, 'image_caption', null, true, $defaultDuration);
        if (!$parsed['ok']) {
            return ['created' => false, 'error' => $parsed['error']];
        }

        $exists = DB::table('wall_presentations')
            ->where('event_id', $eventId)
            ->where('source', 'whatsapp')
            ->where('source_message_id', $sourceMessageId)
            ->exists();

        if ($exists) {
            return ['created' => false, 'error' => 'duplicate'];
        }

        $publicId = strtolower((string) Str::ulid());
        DB::table('wall_presentations')->insert([
            'public_id' => $publicId,
            'event_id' => $eventId,
            'kind' => 'image_caption',
            'source' => 'whatsapp',
            'visual_style' => 'royal_gold',
            'display_mode' => 'next_transition',
            'priority' => 0,
            'inbox_message_id' => $inboxId,
            'source_message_id' => $sourceMessageId,
            'media_id' => $mediaId,
            'media_public_id' => $mediaPublicId,
            'normalized_text' => $parsed['text'],
            'duration_seconds' => $parsed['duration_seconds'],
            'state' => 'waiting_media',
            'revision' => 1,
            'actor_id' => null,
            'operation_id' => null,
            'expires_at' => now()->addMinutes(max(5, $ttlMinutes)),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return [
            'created' => true,
            'presentation_id' => $publicId,
            'duration_seconds' => $parsed['duration_seconds'],
            'char_count' => $parsed['char_count'],
        ];
    }

    /**
     * Create a presentation directly from the authenticated Admin/Operator panel (zero Evolution Go dependency).
     *
     * @param array<string, mixed> $input
     * @return array{replayed:bool,presentation:array<string,mixed>}
     */
    public function createFromAdmin(Event $event, int $actorId, string $operationId, array $input): array
    {
        $kind = (string) ($input['kind'] ?? 'text_notice');
        $style = (string) ($input['visual_style'] ?? 'royal_gold');
        $displayMode = (string) ($input['display_mode'] ?? 'next_transition');
        if (!in_array($kind, ['text_notice', 'image_caption'], true)) {
            throw new RuntimeException('invalid_kind', 422);
        }
        if (!in_array($style, self::VALID_STYLES, true)) {
            throw new RuntimeException('invalid_visual_style', 422);
        }
        if (!in_array($displayMode, self::VALID_MODES, true)) {
            throw new RuntimeException('invalid_display_mode', 422);
        }

        $settings = $event->presentationSettings();
        $explicitDuration = isset($input['duration_seconds']) && $input['duration_seconds'] !== ''
            ? (int) $input['duration_seconds']
            : null;
        $parsePrefix = array_key_exists('parse_prefix', $input)
            ? (bool) $input['parse_prefix']
            : ($explicitDuration === null);

        $parsed = PresentationTextParser::parse(
            (string) ($input['text'] ?? ''),
            $kind,
            $explicitDuration,
            $parsePrefix,
            $settings['default_duration_seconds'],
        );

        if (!$parsed['ok']) {
            throw new RuntimeException($parsed['error'], 422);
        }

        $targetMediaPublicId = $kind === 'image_caption'
            ? trim((string) ($input['media_id'] ?? ''))
            : null;

        if ($kind === 'image_caption' && ($targetMediaPublicId === null || $targetMediaPublicId === '')) {
            throw new RuntimeException('missing_media_id', 422);
        }

        $res = DB::transaction(function () use ($event, $actorId, $operationId, $kind, $style, $displayMode, $parsed, $targetMediaPublicId, $settings): array {
            $existing = DB::table('wall_presentations')
                ->where('actor_id', $actorId)
                ->where('operation_id', $operationId)
                ->first();

            if ($existing !== null) {
                return ['replayed' => true, 'row' => $existing, 'outbox_id' => null];
            }

            // Strict lock order: event_counters -> media -> media_editorial -> wall_presentations
            $counter = DB::table('event_counters')
                ->where('event_id', $event->id)
                ->lockForUpdate()
                ->first();

            if ($counter === null) {
                throw new RuntimeException('missing_event_counters', 500);
            }

            $mediaId = null;
            if ($kind === 'image_caption') {
                $eligible = MediaVisibilityScope::applyPublicVisible(
                    DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id'),
                    (int) $event->id
                )
                    ->where('media.public_id', $targetMediaPublicId)
                    ->where('media.media_type', 'image')
                    ->select(['media.id', 'media.public_id'])
                    ->first();

                if ($eligible === null) {
                    throw new RuntimeException('media_not_eligible', 422);
                }
                $mediaId = (int) $eligible->id;
            }

            $publicId = strtolower((string) Str::ulid());
            $nextRev = (int) ($counter->last_presentation_rev ?? 0) + 1;
            DB::table('event_counters')->where('event_id', $event->id)->update([
                'last_presentation_rev' => $nextRev,
                'updated_at' => now(),
            ]);

            $immediate = $displayMode === 'show_now';
            $id = DB::table('wall_presentations')->insertGetId([
                'public_id' => $publicId,
                'event_id' => $event->id,
                'kind' => $kind,
                'source' => 'admin',
                'visual_style' => $style,
                'display_mode' => $displayMode,
                'priority' => $immediate ? 10 : 0,
                'inbox_message_id' => null,
                'source_message_id' => null,
                'media_id' => $mediaId,
                'media_public_id' => $targetMediaPublicId,
                'normalized_text' => $parsed['text'],
                'duration_seconds' => $parsed['duration_seconds'],
                'state' => 'queued',
                'revision' => 1,
                'actor_id' => $actorId,
                'operation_id' => $operationId,
                'expires_at' => now()->addMinutes($settings['default_ttl_minutes']),
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $outboxId = $this->insertRevisionSignalOutbox(
                (int) $event->id,
                $nextRev,
                $immediate ? 'show_now' : 'enqueued',
                $publicId,
                $immediate,
            );
            $row = DB::table('wall_presentations')->where('id', $id)->first();

            return ['replayed' => false, 'row' => $row, 'outbox_id' => $outboxId, 'pres_rev' => $nextRev];
        }, 5);

        if (!$res['replayed']) {
            $this->afterPresentationCommit((int) $event->id, (string) $event->slug, $res['outbox_id']);
            $this->audit->record('presentation', 'created', 'info', [
                'source' => 'admin',
                'kind' => $kind,
                'display_mode' => $displayMode,
                'visual_style' => $style,
                'presentation_id' => $res['row']->public_id,
                'duration_seconds' => (int) $res['row']->duration_seconds,
                'pres_rev' => $res['pres_rev'] ?? null,
            ], (int) $event->id, $targetMediaPublicId, actorId: $actorId);
        }

        return [
            'replayed' => (bool) $res['replayed'],
            'presentation' => $this->formatAdminRow($res['row']),
        ];
    }

    /**
     * Promote waiting_media presentations to queued INSIDE an active publish/approve/restore transaction.
     * Caller MUST already hold the lock on event_counters (strict lock ordering).
     *
     * @return array{outbox_id:int,activated_count:int,pres_rev:int}|null
     */
    public function activateWaitingForMediaInTx(
        int $eventId,
        int $mediaId,
        int $ttlMinutes = 30,
    ): ?array {
        $waiting = DB::table('wall_presentations')
            ->where('event_id', $eventId)
            ->where('media_id', $mediaId)
            ->where('state', 'waiting_media')
            ->lockForUpdate()
            ->get(['id', 'public_id', 'revision']);

        if ($waiting->isEmpty()) {
            return null;
        }

        $now = now();
        $expiresAt = $now->copy()->addMinutes(max(5, $ttlMinutes));
        foreach ($waiting as $row) {
            DB::table('wall_presentations')->where('id', (int) $row->id)->update([
                'state' => 'queued',
                'revision' => (int) $row->revision + 1,
                'expires_at' => $expiresAt,
                'updated_at' => $now,
            ]);
        }

        $currentPresRev = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_presentation_rev') ?? 0);
        $nextRev = $currentPresRev + 1;
        DB::table('event_counters')->where('event_id', $eventId)->update([
            'last_presentation_rev' => $nextRev,
            'updated_at' => $now,
        ]);

        $firstPublicId = (string) $waiting->first()->public_id;
        $outboxId = $this->insertRevisionSignalOutbox($eventId, $nextRev, 'enqueued', $firstPublicId, false);

        return [
            'outbox_id' => $outboxId,
            'activated_count' => $waiting->count(),
            'pres_rev' => $nextRev,
        ];
    }

    /**
     * Cancel waiting_media/queued/displaying presentations referencing a hidden/rejected/failed/deleted media.
     * Caller MUST already hold event_counters lock if inside EditorialService transaction.
     *
     * @return array{outbox_id:?int,cancelled_count:int,pres_rev:?int}|null
     */
    public function cancelActiveForMediaInTx(int $eventId, int $mediaId, string $reason): ?array
    {
        $active = DB::table('wall_presentations')
            ->where('event_id', $eventId)
            ->where('media_id', $mediaId)
            ->whereIn('state', ['waiting_media', 'queued', 'displaying'])
            ->lockForUpdate()
            ->get(['id', 'public_id', 'state', 'revision']);

        if ($active->isEmpty()) {
            return null;
        }

        $now = now();
        $wasPublic = false;
        foreach ($active as $row) {
            if (in_array((string) $row->state, ['queued', 'displaying'], true)) {
                $wasPublic = true;
            }
            DB::table('wall_presentations')->where('id', (int) $row->id)->update([
                'state' => 'cancelled',
                'cancelled_at' => $now,
                'cancelled_reason' => mb_substr($reason, 0, 64),
                'revision' => (int) $row->revision + 1,
                'updated_at' => $now,
            ]);
        }

        $outboxId = null;
        $nextRev = null;
        if ($wasPublic) {
            $currentPresRev = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_presentation_rev') ?? 0);
            $nextRev = $currentPresRev + 1;
            DB::table('event_counters')->where('event_id', $eventId)->update([
                'last_presentation_rev' => $nextRev,
                'updated_at' => $now,
            ]);
            $outboxId = $this->insertRevisionSignalOutbox($eventId, $nextRev, 'cancelled', (string) $active->first()->public_id, true);
        }

        return [
            'outbox_id' => $outboxId,
            'cancelled_count' => $active->count(),
            'pres_rev' => $nextRev,
        ];
    }

    /**
     * Cancel active presentations for a media outside an existing transaction (e.g. terminal ProcessMediaJob failure).
     */
    public function cancelActiveForMediaStandalone(int $eventId, int $mediaId, string $reason): void
    {
        $res = DB::transaction(function () use ($eventId, $mediaId, $reason): ?array {
            DB::table('event_counters')->where('event_id', $eventId)->lockForUpdate()->first();

            return $this->cancelActiveForMediaInTx($eventId, $mediaId, $reason);
        }, 5);

        if ($res !== null && !empty($res['outbox_id'])) {
            $this->afterPresentationCommit($eventId, null, (int) $res['outbox_id']);
        }
    }

    /**
     * Cancel a single presentation from the admin panel with optional optimistic CAS on revision.
     *
     * @return array<string, mixed>
     */
    public function cancel(int $eventId, string $publicId, int $actorId, ?int $expectedRevision = null): array
    {
        $res = DB::transaction(function () use ($eventId, $publicId, $expectedRevision): array {
            $counter = DB::table('event_counters')->where('event_id', $eventId)->lockForUpdate()->first();
            if ($counter === null) {
                throw new RuntimeException('missing_event_counters', 500);
            }

            $row = DB::table('wall_presentations')
                ->where('event_id', $eventId)
                ->where('public_id', $publicId)
                ->lockForUpdate()
                ->first();

            if ($row === null) {
                throw new RuntimeException('presentation_not_found', 404);
            }
            if ($expectedRevision !== null && (int) $row->revision !== $expectedRevision) {
                throw new RuntimeException('revision_conflict:'.((int) $row->revision), 409);
            }
            if (in_array((string) $row->state, self::TERMINAL_STATES, true)) {
                return ['changed' => false, 'row' => $row, 'outbox_id' => null];
            }

            $now = now();
            $nextPresRev = (int) ($counter->last_presentation_rev ?? 0) + 1;
            DB::table('event_counters')->where('event_id', $eventId)->update([
                'last_presentation_rev' => $nextPresRev,
                'updated_at' => $now,
            ]);

            DB::table('wall_presentations')->where('id', (int) $row->id)->update([
                'state' => 'cancelled',
                'cancelled_at' => $now,
                'cancelled_reason' => 'admin_cancelled',
                'revision' => (int) $row->revision + 1,
                'updated_at' => $now,
            ]);

            $outboxId = $this->insertRevisionSignalOutbox($eventId, $nextPresRev, 'cancelled', $publicId, true);
            $updated = DB::table('wall_presentations')->where('id', (int) $row->id)->first();

            return ['changed' => true, 'row' => $updated, 'outbox_id' => $outboxId, 'pres_rev' => $nextPresRev];
        }, 5);

        if ($res['changed']) {
            $this->afterPresentationCommit($eventId, null, $res['outbox_id']);
            $this->audit->record('presentation', 'cancelled', 'info', [
                'presentation_id' => $publicId,
                'pres_rev' => $res['pres_rev'] ?? null,
            ], $eventId, $res['row']->media_public_id, actorId: $actorId);
        }

        return $this->formatAdminRow($res['row']);
    }

    /**
     * Re-display an existing presentation by creating a fresh queued entry (preserves original audit history).
     *
     * @return array{replayed:bool,presentation:array<string,mixed>}
     */
    public function requeue(
        Event $event,
        string $sourcePublicId,
        int $actorId,
        string $operationId,
        string $displayMode = 'next_transition',
    ): array {
        $orig = DB::table('wall_presentations')
            ->where('event_id', $event->id)
            ->where('public_id', $sourcePublicId)
            ->first();

        if ($orig === null) {
            throw new RuntimeException('presentation_not_found', 404);
        }

        return $this->createFromAdmin($event, $actorId, $operationId, [
            'kind' => (string) $orig->kind,
            'text' => (string) $orig->normalized_text,
            'duration_seconds' => (int) $orig->duration_seconds,
            'parse_prefix' => false,
            'visual_style' => (string) $orig->visual_style,
            'display_mode' => $displayMode,
            'media_id' => $orig->media_public_id,
        ]);
    }

    /**
     * Record atomic, ownership-validated, idempotent playback confirmation
     * (started/completed/skipped/interrupted/failed) from an authenticated paired official TV.
     *
     * Guarantees:
     * - Strict at-most-once transitions: terminal states are NEVER reopened or overwritten.
     * - Exclusive playback ownership: a 2nd session or 2nd tab (different playback_id) cannot hijack a displaying presentation (409).
     * - Out-of-order completion (completed arriving while still queued on the official TV) is safely finalized so the notice never replays.
     * - Idempotency key is bound to (presentation_id, session_id, playback_id, event_type).
     *
     * @param array<string, mixed> $metrics
     * @return array{replayed:bool,accepted:bool,ignored?:bool,reason?:?string,state:string,presentation_rev:int}
     */
    public function confirmPlaybackEvent(
        int $eventId,
        int $sessionId,
        string $publicId,
        string $playbackId,
        string $eventType,
        ?int $visibleMs = null,
        ?string $reason = null,
        array $metrics = [],
    ): array {
        if (!in_array($eventType, ['started', 'completed', 'skipped', 'interrupted', 'failed'], true)) {
            throw new RuntimeException('invalid_playback_event', 422);
        }

        $safeReason = $this->sanitizeInterruptReason($reason, $eventType);
        $clampedVisibleMs = $visibleMs !== null ? max(0, min(600000, $visibleMs)) : null;

        $res = DB::transaction(function () use ($eventId, $sessionId, $publicId, $playbackId, $eventType, $clampedVisibleMs, $safeReason): array {
            $counter = DB::table('event_counters')->where('event_id', $eventId)->lockForUpdate()->first();
            if ($counter === null) {
                throw new RuntimeException('missing_event_counters', 500);
            }

            $row = DB::table('wall_presentations')
                ->where('event_id', $eventId)
                ->where('public_id', $publicId)
                ->lockForUpdate()
                ->first();

            if ($row === null) {
                throw new RuntimeException('presentation_not_found', 404);
            }

            $currentPresRev = (int) ($counter->last_presentation_rev ?? 0);
            $curState = (string) $row->state;

            // Validate playback_id binding to (presentation_id, session_id) for strict ownership & idempotency
            $existingPlaybacks = DB::table('wall_presentation_playbacks')
                ->where('playback_id', $playbackId)
                ->get(['presentation_id', 'session_id', 'event_type']);

            foreach ($existingPlaybacks as $ep) {
                if ((int) $ep->presentation_id !== (int) $row->id || (int) $ep->session_id !== $sessionId) {
                    throw new RuntimeException('playback_ownership_mismatch', 409);
                }
                if ((string) $ep->event_type === $eventType) {
                    return [
                        'replayed' => true,
                        'accepted' => true,
                        'ignored' => false,
                        'reason' => null,
                        'state' => $curState,
                        'pres_rev' => $currentPresRev,
                        'outbox_id' => null,
                        'row' => $row,
                    ];
                }
            }

            // Terminal states are strictly immutable: treat late/out-of-order events safely without reopening
            if (in_array($curState, self::TERMINAL_STATES, true)) {
                return [
                    'replayed' => false,
                    'accepted' => false,
                    'ignored' => true,
                    'reason' => 'already_terminal',
                    'state' => $curState,
                    'pres_rev' => $currentPresRev,
                    'outbox_id' => null,
                    'row' => $row,
                ];
            }

            if ($curState === 'waiting_media') {
                throw new RuntimeException('presentation_not_ready', 409);
            }

            $now = now();
            $expiresAt = Carbon::parse($row->expires_at);
            $nextState = $curState;
            $updates = [];
            $outboxAction = $eventType;
            $accepted = true;
            $resultReason = null;

            if ($eventType === 'started') {
                if ($curState === 'queued') {
                    if ($expiresAt->lte($now)) {
                        $nextState = 'expired';
                        $accepted = false;
                        $resultReason = 'expired';
                        $outboxAction = 'expired';
                        $updates = [
                            'state' => 'expired',
                            'cancelled_at' => $now,
                            'cancelled_reason' => 'ttl_expired',
                            'revision' => (int) $row->revision + 1,
                            'updated_at' => $now,
                        ];
                    } else {
                        $nextState = 'displaying';
                        $updates = [
                            'state' => 'displaying',
                            'started_at' => $now,
                            'active_playback_id' => $playbackId,
                            'displayed_by_session_id' => $sessionId,
                            // Keep editorial revision unchanged on runtime TV playback start so an operator
                            // clicking Cancel immediately after sending never hits a spurious 409 Conflict.
                            'updated_at' => $now,
                        ];
                    }
                } elseif ($curState === 'displaying') {
                    $sameOwner = (int) ($row->displayed_by_session_id ?? 0) === $sessionId
                        && (string) ($row->active_playback_id ?? '') === $playbackId;
                    if ($sameOwner) {
                        return [
                            'replayed' => true,
                            'accepted' => true,
                            'ignored' => false,
                            'reason' => null,
                            'state' => 'displaying',
                            'pres_rev' => $currentPresRev,
                            'outbox_id' => null,
                            'row' => $row,
                        ];
                    }
                    throw new RuntimeException('already_displaying', 409);
                }
            } else {
                // Terminal playback events: completed, skipped, interrupted, failed
                if ($curState === 'displaying') {
                    $sameOwner = (int) ($row->displayed_by_session_id ?? 0) === $sessionId
                        && (string) ($row->active_playback_id ?? '') === $playbackId;
                    if (!$sameOwner) {
                        throw new RuntimeException('playback_ownership_mismatch', 409);
                    }
                }

                // Out-of-order completion while still queued on official TV is accepted atomically to guarantee at-most-once
                $estimatedStarted = $row->started_at !== null
                    ? $row->started_at
                    : ($clampedVisibleMs !== null && $clampedVisibleMs > 0
                        ? $now->copy()->subMilliseconds($clampedVisibleMs)
                        : $now);

                if ($eventType === 'completed') {
                    $nextState = 'completed';
                    $updates = [
                        'state' => 'completed',
                        'started_at' => $estimatedStarted,
                        'completed_at' => $now,
                        'active_playback_id' => $playbackId,
                        'displayed_by_session_id' => $sessionId,
                        'actual_visible_ms' => $clampedVisibleMs ?? $row->actual_visible_ms,
                        'revision' => (int) $row->revision + 1,
                        'updated_at' => $now,
                    ];
                } else {
                    // skipped, interrupted, failed -> terminal state `interrupted` (NEVER re-queued automatically!)
                    $nextState = 'interrupted';
                    $outboxAction = 'interrupted';
                    $resultReason = $safeReason;
                    $updates = [
                        'state' => 'interrupted',
                        'started_at' => $estimatedStarted,
                        'cancelled_at' => $now,
                        'cancelled_reason' => $safeReason,
                        'active_playback_id' => $playbackId,
                        'displayed_by_session_id' => $sessionId,
                        'actual_visible_ms' => $clampedVisibleMs ?? $row->actual_visible_ms,
                        'revision' => (int) $row->revision + 1,
                        'updated_at' => $now,
                    ];
                }
            }

            if ($accepted) {
                DB::table('wall_presentation_playbacks')->insert([
                    'presentation_id' => (int) $row->id,
                    'session_id' => $sessionId,
                    'playback_id' => $playbackId,
                    'event_type' => $eventType,
                    'visible_ms' => $clampedVisibleMs,
                    'created_at' => $now,
                ]);
            }

            $outboxId = null;
            $nextPresRev = $currentPresRev;
            if ($updates !== []) {
                DB::table('wall_presentations')->where('id', (int) $row->id)->update($updates);
                $nextPresRev++;
                DB::table('event_counters')->where('event_id', $eventId)->update([
                    'last_presentation_rev' => $nextPresRev,
                    'updated_at' => $now,
                ]);
                $outboxId = $this->insertRevisionSignalOutbox($eventId, $nextPresRev, $outboxAction, $publicId, false);
            }

            return [
                'replayed' => false,
                'accepted' => $accepted,
                'ignored' => false,
                'reason' => $resultReason,
                'state' => $nextState,
                'pres_rev' => $nextPresRev,
                'outbox_id' => $outboxId,
                'row' => $row,
            ];
        }, 5);

        if (!$res['replayed'] && $res['outbox_id'] !== null) {
            $this->afterPresentationCommit($eventId, null, (int) $res['outbox_id']);
            $row = $res['row'];
            $auditMeta = [
                'presentation_id' => $publicId,
                'playback_id' => $playbackId,
                'session_id' => $sessionId,
                'source' => (string) $row->source,
                'state' => $res['state'],
                'duration_seconds' => (int) $row->duration_seconds,
                'visible_ms' => $clampedVisibleMs,
                'reason' => $res['reason'] ?? ($eventType !== 'started' && $eventType !== 'completed' ? $safeReason : null),
            ];
            foreach ([
                'arrival_to_visible_ms',
                'overhold_ms',
                'transition_ms',
                'fallback_used',
                'cache_hit',
            ] as $mk) {
                if (array_key_exists($mk, $metrics) && $metrics[$mk] !== null) {
                    $auditMeta[$mk] = $metrics[$mk];
                }
            }
            $level = in_array($eventType, ['failed', 'interrupted'], true) ? 'warning' : 'info';
            $this->audit->record('presentation', 'tv_'.$eventType, $level, $auditMeta, $eventId);
        }

        return [
            'replayed' => (bool) $res['replayed'],
            'accepted' => (bool) $res['accepted'],
            'ignored' => (bool) ($res['ignored'] ?? false),
            'reason' => $res['reason'] ?? null,
            'state' => (string) $res['state'],
            'presentation_rev' => (int) $res['pres_rev'],
        ];
    }

    /**
     * Expire stale queued/waiting presentations past expires_at and mark orphaned displaying rows as terminal `interrupted`.
     * NEVER returns a started presentation back to `queued` automatically (strict at-most-once policy).
     */
    public function expireStalePresentations(): int
    {
        $eventsToNotify = [];
        $interruptedAudits = [];
        $totalChanged = 0;

        $eventIds = DB::table('wall_presentations')
            ->whereIn('state', ['waiting_media', 'queued', 'displaying'])
            ->distinct()
            ->pluck('event_id');

        foreach ($eventIds as $rawEventId) {
            $eventId = (int) $rawEventId;
            $out = DB::transaction(function () use ($eventId): array {
                $counter = DB::table('event_counters')->where('event_id', $eventId)->lockForUpdate()->first();
                if ($counter === null) {
                    return ['changed' => 0, 'outbox_id' => null, 'interrupted_rows' => []];
                }

                $now = now();
                $expiredQueued = DB::table('wall_presentations')
                    ->where('event_id', $eventId)
                    ->where('state', 'queued')
                    ->where('expires_at', '<=', $now)
                    ->update([
                        'state' => 'expired',
                        'cancelled_at' => $now,
                        'cancelled_reason' => DB::raw("COALESCE(cancelled_reason, 'ttl_expired')"),
                        'revision' => DB::raw('revision + 1'),
                        'updated_at' => $now,
                    ]);

                $expiredWaiting = DB::table('wall_presentations')
                    ->where('event_id', $eventId)
                    ->where('state', 'waiting_media')
                    ->where('expires_at', '<=', $now)
                    ->update([
                        'state' => 'expired',
                        'cancelled_at' => $now,
                        'cancelled_reason' => DB::raw("COALESCE(cancelled_reason, 'ttl_expired')"),
                        'revision' => DB::raw('revision + 1'),
                        'updated_at' => $now,
                    ]);

                // Presentations stuck in `displaying` past expires_at or past duration + 45s transition to terminal `interrupted`.
                // They are NEVER automatically re-queued; an operator may explicitly click Reexibir to create a fresh ID.
                $stuckRows = DB::table('wall_presentations')
                    ->where('event_id', $eventId)
                    ->where('state', 'displaying')
                    ->where(function ($q) use ($now): void {
                        $q->where('expires_at', '<=', $now)
                            ->orWhere(function ($q2) use ($now): void {
                                $q2->whereNotNull('started_at')
                                    ->whereRaw("started_at + ((duration_seconds + 45) * interval '1 second') <= ?", [$now]);
                            });
                    })
                    ->lockForUpdate()
                    ->get(['id', 'public_id', 'source', 'duration_seconds', 'active_playback_id', 'displayed_by_session_id', 'expires_at']);

                $interruptedCount = 0;
                $interruptedList = [];
                foreach ($stuckRows as $sr) {
                    $reason = Carbon::parse($sr->expires_at)->lte($now)
                        ? 'expired_during_display'
                        : 'playback_interrupted_timeout';
                    $updated = DB::table('wall_presentations')
                        ->where('id', (int) $sr->id)
                        ->where('state', 'displaying')
                        ->update([
                            'state' => 'interrupted',
                            'cancelled_at' => $now,
                            'cancelled_reason' => $reason,
                            'revision' => DB::raw('revision + 1'),
                            'updated_at' => $now,
                        ]);
                    if ($updated > 0) {
                        $interruptedCount += $updated;
                        $interruptedList[] = [
                            'event_id' => $eventId,
                            'presentation_id' => (string) $sr->public_id,
                            'playback_id' => $sr->active_playback_id,
                            'session_id' => $sr->displayed_by_session_id ? (int) $sr->displayed_by_session_id : null,
                            'source' => (string) $sr->source,
                            'duration_seconds' => (int) $sr->duration_seconds,
                            'reason' => $reason,
                        ];
                    }
                }

                $outboxId = null;
                if (($expiredQueued + $interruptedCount) > 0) {
                    $nextRev = (int) ($counter->last_presentation_rev ?? 0) + 1;
                    DB::table('event_counters')->where('event_id', $eventId)->update([
                        'last_presentation_rev' => $nextRev,
                        'updated_at' => $now,
                    ]);
                    $outboxId = $this->insertRevisionSignalOutbox($eventId, $nextRev, $interruptedCount > 0 ? 'interrupted' : 'expired', 'batch', false);
                }

                return [
                    'changed' => $expiredQueued + $expiredWaiting + $interruptedCount,
                    'outbox_id' => $outboxId,
                    'interrupted_rows' => $interruptedList,
                ];
            }, 5);

            $totalChanged += (int) $out['changed'];
            if (!empty($out['outbox_id'])) {
                $eventsToNotify[] = ['event_id' => $eventId, 'outbox_id' => (int) $out['outbox_id']];
            }
            foreach ($out['interrupted_rows'] as $ir) {
                $interruptedAudits[] = $ir;
            }
        }

        foreach ($eventsToNotify as $ev) {
            $this->afterPresentationCommit($ev['event_id'], null, $ev['outbox_id']);
        }
        foreach ($interruptedAudits as $ir) {
            $this->audit->record('presentation', 'interrupted', 'warning', [
                'presentation_id' => $ir['presentation_id'],
                'playback_id' => $ir['playback_id'],
                'session_id' => $ir['session_id'],
                'source' => $ir['source'],
                'state' => 'interrupted',
                'duration_seconds' => $ir['duration_seconds'],
                'reason' => $ir['reason'],
            ], (int) $ir['event_id']);
        }

        return $totalChanged;
    }

    /**
     * Build the sanitized public queued presentation list for the paired official TV.
     * STRICTLY returns `state = 'queued'` (non-expired) only — once a presentation enters `displaying`,
     * no second tab, second TV, or post-reload screen can schedule it again automatically.
     *
     * @return array<int, array<string, mixed>>
     */
    public function buildPublicActiveQueue(int $eventId): array
    {
        $rows = DB::table('wall_presentations')
            ->where('event_id', $eventId)
            ->where('state', 'queued')
            ->where('expires_at', '>', now())
            ->orderByDesc('priority')
            ->orderBy('id')
            ->limit(50)
            ->get();

        if ($rows->isEmpty()) {
            return [];
        }

        $mediaIds = $rows
            ->where('kind', 'image_caption')
            ->pluck('media_id')
            ->filter()
            ->map(static fn ($id) => (int) $id)
            ->unique()
            ->values()
            ->all();

        $mediaProjections = [];
        if ($mediaIds !== []) {
            $mediaRows = MediaVisibilityScope::applyPublicVisible(
                DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id'),
                $eventId
            )
                ->whereIn('media.id', $mediaIds)
                ->where('media.media_type', 'image')
                ->select([
                    'media.id',
                    'media.public_id',
                    'media.media_type',
                    'media.mime',
                    'media.width',
                    'media.height',
                    'media.duration_ms',
                    'media.published_sequence',
                    'media.public_version',
                    'media.active_generation',
                    'media.first_published_at',
                    'media.processing_status',
                    'media.safety_status',
                    'media_editorial.hidden',
                    'media_editorial.featured',
                    'media_editorial.feature_sequence',
                    'media_editorial.revision as editorial_revision',
                ])
                ->get();

            foreach ($this->projections->buildMany($mediaRows) as $proj) {
                $mediaProjections[$proj['id']] = $proj;
            }
        }

        $items = [];
        foreach ($rows as $row) {
            $mediaProj = null;
            if ($row->kind === 'image_caption') {
                $pubId = (string) ($row->media_public_id ?? '');
                if ($pubId === '' || !isset($mediaProjections[$pubId])) {
                    // Fail-closed: never emit an image_caption if its photo is hidden, unapproved, or deleted
                    continue;
                }
                $mediaProj = $mediaProjections[$pubId];
            }

            $items[] = [
                'id' => (string) $row->public_id,
                'kind' => (string) $row->kind,
                'visualStyle' => (string) $row->visual_style,
                'displayMode' => (string) $row->display_mode,
                'priority' => (int) $row->priority,
                'text' => (string) $row->normalized_text,
                'durationSeconds' => (int) $row->duration_seconds,
                'state' => (string) $row->state,
                'revision' => (int) $row->revision,
                'activePlaybackId' => $row->active_playback_id,
                'expiresAt' => TimestampFormatter::toIso8601($row->expires_at),
                'createdAt' => TimestampFormatter::toIso8601($row->created_at),
                'media' => $mediaProj,
            ];
        }

        return $items;
    }

    /**
     * Lightweight read-only ownership map of currently displaying presentations (zero text/PII).
     * Lets the owning official TV confirm its active presentation was not cancelled or hidden,
     * while preventing any other tab or post-reload browser from scheduling it again.
     *
     * @return array<int, array<string, mixed>>
     */
    public function buildPublicDisplayingList(int $eventId): array
    {
        $rows = DB::table('wall_presentations')
            ->where('event_id', $eventId)
            ->where('state', 'displaying')
            ->where('expires_at', '>', now())
            ->orderBy('id')
            ->limit(10)
            ->get(['public_id', 'kind', 'media_id', 'media_public_id', 'active_playback_id', 'displayed_by_session_id', 'revision']);

        if ($rows->isEmpty()) {
            return [];
        }

        $visibleMediaIds = [];
        $mediaIds = $rows->where('kind', 'image_caption')->pluck('media_id')->filter()->map(static fn ($id) => (int) $id)->unique()->all();
        if ($mediaIds !== []) {
            $visibleMediaIds = MediaVisibilityScope::applyPublicVisible(
                DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id'),
                $eventId
            )
                ->whereIn('media.id', $mediaIds)
                ->where('media.media_type', 'image')
                ->pluck('media.id')
                ->map(static fn ($id) => (int) $id)
                ->flip()
                ->all();
        }

        $out = [];
        foreach ($rows as $row) {
            if ($row->kind === 'image_caption' && (!isset($row->media_id) || !isset($visibleMediaIds[(int) $row->media_id]))) {
                continue;
            }
            $out[] = [
                'id' => (string) $row->public_id,
                'activePlaybackId' => $row->active_playback_id,
                'sessionId' => $row->displayed_by_session_id ? (int) $row->displayed_by_session_id : null,
                'revision' => (int) $row->revision,
                'mediaId' => $row->media_public_id,
            ];
        }

        return $out;
    }

    private function sanitizeInterruptReason(?string $reason, string $eventType): string
    {
        if (is_string($reason) && in_array($reason, self::ALLOWED_INTERRUPT_REASONS, true)) {
            return $reason;
        }

        return match ($eventType) {
            'skipped' => 'operator_skipped',
            'failed' => 'playback_failed',
            default => 'playback_interrupted',
        };
    }

    /**
     * List presentations for authenticated Admin/Operator management UI.
     *
     * @return array{items:array<int,array<string,mixed>>,counts:array<string,int>}
     */
    public function listForAdmin(
        int $eventId,
        string $stateFilter = 'all',
        string $kindFilter = 'all',
        int $limit = 60,
    ): array {
        $limit = max(1, min(100, $limit));
        $query = DB::table('wall_presentations')
            ->leftJoin('users', 'users.id', '=', 'wall_presentations.actor_id')
            ->leftJoin('media', 'media.id', '=', 'wall_presentations.media_id')
            ->leftJoin('wall_player_sessions', 'wall_player_sessions.id', '=', 'wall_presentations.displayed_by_session_id')
            ->where('wall_presentations.event_id', $eventId);

        if ($stateFilter === 'active') {
            $query->whereIn('wall_presentations.state', ['waiting_media', 'queued', 'displaying']);
        } elseif ($stateFilter === 'history') {
            $query->whereIn('wall_presentations.state', self::TERMINAL_STATES);
        } elseif (in_array($stateFilter, self::VALID_STATES, true)) {
            $query->where('wall_presentations.state', $stateFilter);
        }

        if (in_array($kindFilter, ['text_notice', 'image_caption'], true)) {
            $query->where('wall_presentations.kind', $kindFilter);
        }

        $rows = $query
            ->orderByDesc('wall_presentations.id')
            ->limit($limit)
            ->select([
                'wall_presentations.*',
                'users.username as actor_username',
                'users.name as actor_name',
                'media.active_generation as media_generation',
                'media.processing_status as media_processing_status',
                'media.deleted_at as media_deleted_at',
                'wall_player_sessions.player_id as tv_player_id',
            ])
            ->get();

        $countsRaw = DB::table('wall_presentations')
            ->where('event_id', $eventId)
            ->selectRaw('state, COUNT(*)::int as total')
            ->groupBy('state')
            ->pluck('total', 'state')
            ->all();

        $counts = [
            'waiting_media' => (int) ($countsRaw['waiting_media'] ?? 0),
            'queued' => (int) ($countsRaw['queued'] ?? 0),
            'displaying' => (int) ($countsRaw['displaying'] ?? 0),
            'completed' => (int) ($countsRaw['completed'] ?? 0),
            'interrupted' => (int) ($countsRaw['interrupted'] ?? 0),
            'expired' => (int) ($countsRaw['expired'] ?? 0),
            'cancelled' => (int) ($countsRaw['cancelled'] ?? 0),
        ];
        $counts['active'] = $counts['waiting_media'] + $counts['queued'] + $counts['displaying'];
        $counts['total'] = array_sum(array_slice($counts, 0, 7));

        return [
            'items' => $rows->map(fn ($r) => $this->formatAdminRow($r))->values()->all(),
            'counts' => $counts,
        ];
    }

    /**
     * Immediately broadcast a presentation revision signal via Reverb with fail-safe fallback to worker-realtime.
     */
    public function afterPresentationCommit(int $eventId, ?string $slug, ?int $outboxId): void
    {
        try {
            $this->eventCache->invalidate($eventId, $slug);
        } catch (Throwable) {
            // Committed PG state remains authoritative
        }

        if ($outboxId !== null && $outboxId > 0) {
            try {
                (new DispatchOutboxJob($outboxId))->handle($this->audit);
            } catch (Throwable) {
                $this->dispatcher->dispatch(
                    new DispatchOutboxJob($outboxId),
                    'realtime',
                    'realtime',
                    $eventId,
                );
            }
        }
    }

    private function insertRevisionSignalOutbox(
        int $eventId,
        int $presRev,
        string $action,
        string $presentationPublicId,
        bool $immediate,
    ): int {
        // Strictly revision-only payload: ZERO text, ZERO caption, ZERO media URLs over shared Reverb channel!
        return (int) DB::table('outbox')->insertGetId([
            'event_id' => $eventId,
            'kind' => 'wall.presentations',
            'dedupe_key' => "wall.presentations:{$eventId}:{$presRev}",
            'payload' => json_encode([
                'presentation_rev' => $presRev,
                'action' => $action,
                'presentation_id' => $presentationPublicId,
                'immediate' => $immediate,
            ], JSON_UNESCAPED_UNICODE),
            'state' => 'pending',
            'available_at' => now(),
            'created_at' => now(),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatAdminRow(object $row): array
    {
        $thumb = null;
        if (
            $row->kind === 'image_caption'
            && !empty($row->media_public_id)
            && empty($row->media_deleted_at)
            && (($row->media_processing_status ?? 'ready') === 'ready')
        ) {
            $gen = max(1, (int) ($row->media_generation ?? 1));
            $thumb = $this->projections->variantUrl((string) $row->media_public_id, 'thumb_320', $gen);
        }

        return [
            'id' => (string) $row->public_id,
            'kind' => (string) $row->kind,
            'source' => (string) $row->source,
            'visual_style' => (string) $row->visual_style,
            'display_mode' => (string) $row->display_mode,
            'priority' => (int) $row->priority,
            'text' => (string) $row->normalized_text,
            'duration_seconds' => (int) $row->duration_seconds,
            'state' => (string) $row->state,
            'revision' => (int) $row->revision,
            'media_id' => $row->media_public_id,
            'thumb_url' => $thumb,
            'actor_username' => $row->actor_username ?? null,
            'actor_name' => $row->actor_name ?? null,
            'tv_player_id' => $row->tv_player_id ?? null,
            'actual_visible_ms' => $row->actual_visible_ms !== null ? (int) $row->actual_visible_ms : null,
            'cancelled_reason' => $row->cancelled_reason,
            'expires_at' => TimestampFormatter::toIso8601($row->expires_at),
            'started_at' => TimestampFormatter::toIso8601($row->started_at),
            'completed_at' => TimestampFormatter::toIso8601($row->completed_at),
            'cancelled_at' => TimestampFormatter::toIso8601($row->cancelled_at),
            'created_at' => TimestampFormatter::toIso8601($row->created_at),
            'updated_at' => TimestampFormatter::toIso8601($row->updated_at),
        ];
    }
}
