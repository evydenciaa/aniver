<?php
declare(strict_types=1);

namespace App\Modules\Wall\Http\Controllers;

use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Media\Support\MediaVisibilityScope;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\EventCacheService;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Operations\Support\TimestampFormatter;
use App\Modules\Presentations\Services\PresentationService;
use App\Modules\Publication\Jobs\DispatchOutboxJob;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class WallController
{
    public function __construct(
        private readonly ProjectionBuilder $projections,
        private readonly EventCacheService $eventCache,
        private readonly SafeQueueDispatcher $dispatcher,
        private readonly AuditLogService $audit,
        private readonly PresentationService $presentations,
    ) {}

    public function publicState(Request $request): Response
    {
        $event = $request->attributes->get('aniver.event_meta');
        if (!is_array($event)) {
            $event = $this->eventCache->currentMeta();
        }
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $eventId = $event['id'];
        if (isset($event['wm'], $event['wall_rev'], $event['pres_rev'])) {
            $wm = (int) $event['wm'];
            $rev = (int) $event['wall_rev'];
            $presRev = (int) $event['pres_rev'];
        } else {
            $ver = $this->eventCache->versions($eventId);
            $wm = $ver['wm'];
            $rev = $ver['wall_rev'];
            $presRev = (int) ($ver['pres_rev'] ?? 0);
        }
        $etag = "W/\"ws192-{$eventId}-{$wm}-{$rev}-{$presRev}\"";

        if ($request->headers->get('If-None-Match') === $etag) {
            return response('', 304, [
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
            ]);
        }

        $cacheKey = "wall_state192_json:{$eventId}:{$wm}:{$rev}:{$presRev}";
        $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));

        $jsonBody = $this->eventCache->getRaw($cacheKey);
        if ($jsonBody === null) {
            $epochBefore = $this->eventCache->epochForSlug($slug);
            $state = DB::transaction(function () use ($eventId): array {
                $counters = DB::table('event_counters')->where('event_id', $eventId)->first(['last_change_seq', 'last_presentation_rev']);
                $watermark = (int) ($counters->last_change_seq ?? 0);
                $actualPresRev = (int) ($counters->last_presentation_rev ?? 0);
                $settings = DB::table('wall_settings')->where('event_id', $eventId)->first();

                $rows = MediaVisibilityScope::applyPublicVisible(
                    DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id'),
                    $eventId
                )
                    ->orderByDesc('media.published_sequence')
                    ->limit(500)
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

                return [
                    'watermark' => $watermark,
                    'presentation_rev' => $actualPresRev,
                    'server_time' => now()->toIso8601String(),
                    'settings' => [
                        'revision' => (int) ($settings->revision ?? 1),
                        'mode' => (string) ($settings->mode ?? 'live'),
                        'paused' => (bool) ($settings->paused ?? false),
                        'feature_enabled' => (bool) ($settings->feature_enabled ?? true),
                        'feature_interval' => (int) ($settings->feature_interval ?? 10),
                        'feature_unit' => (string) ($settings->feature_unit ?? 'media'),
                        'photo_seconds' => (int) ($settings->photo_seconds ?? 6),
                        'video_policy' => (string) ($settings->video_policy ?? 'muted'),
                    ],
                    'items' => $this->projections->buildMany($rows),
                    'presentations' => $this->presentations->buildPublicActiveQueue($eventId),
                    'displaying_presentations' => $this->presentations->buildPublicDisplayingList($eventId),
                ];
            });

            $jsonBody = (string) json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $actualWm = (int) $state['watermark'];
            $actualRev = (int) $state['settings']['revision'];
            $actualPresRev = (int) ($state['presentation_rev'] ?? 0);
            $etag = "W/\"ws192-{$eventId}-{$actualWm}-{$actualRev}-{$actualPresRev}\"";
            if ($actualWm === $wm && $actualRev === $rev && $actualPresRev === $presRev) {
                $this->eventCache->putRawIfFresh($cacheKey, $slug, $epochBefore, $jsonBody, 60);
            }
        }

        return response($jsonBody, 200, [
            'Content-Type' => 'application/json',
            'ETag' => $etag,
            'Cache-Control' => 'private, no-cache',
        ]);
    }

    /**
     * Pair an official TV screen session (requires authenticated operator/admin or valid pairing secret).
     * Token is returned in response body for localStorage; NEVER passed in URLs.
     */
    public function pair(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $pairingSecret = (string) config('aniver.wall.pairing_secret');
        $providedSecret = (string) $request->header('X-Wall-Pairing-Secret', '');
        $authedUser = $request->user()?->active === true;

        if (!$authedUser && ($pairingSecret === '' || !hash_equals($pairingSecret, $providedSecret))) {
            return response()->json(['error' => 'unauthorized_pairing'], 401);
        }

        $data = $request->validate([
            'wall_id' => ['nullable', 'string', 'max:64'],
            'player_id' => ['required', 'string', 'max:80'],
        ]);

        $wallId = $data['wall_id'] ?? 'main';
        $playerId = $data['player_id'];
        $rawToken = Str::random(48);
        $tokenHash = hash('sha256', $rawToken);

        $session = DB::transaction(function () use ($event, $wallId, $playerId, $tokenHash) {
            DB::table('wall_player_sessions')
                ->where('wall_id', $wallId)
                ->where('player_id', $playerId)
                ->where('status', '!=', 'replaced')
                ->update(['status' => 'replaced', 'updated_at' => now()]);

            $nextEpoch = ((int) DB::table('wall_player_sessions')
                ->where('wall_id', $wallId)
                ->where('player_id', $playerId)
                ->max('session_epoch')) + 1;

            $id = DB::table('wall_player_sessions')->insertGetId([
                'event_id' => $event->id,
                'wall_id' => $wallId,
                'player_id' => $playerId,
                'session_epoch' => $nextEpoch,
                'token_hash' => $tokenHash,
                'heartbeat_seq' => 0,
                'last_seen_at' => now(),
                'status' => 'online',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return DB::table('wall_player_sessions')->where('id', $id)->first();
        });

        return response()->json([
            'session_id' => (int) $session->id,
            'wall_id' => $wallId,
            'player_id' => $playerId,
            'session_epoch' => (int) $session->session_epoch,
            'session_token' => $rawToken,
        ], 201);
    }

    public function heartbeat(Request $request): JsonResponse
    {
        $session = $this->authenticateWallSession($request);
        if ($session === null) {
            return response()->json(['error' => 'unauthorized_session'], 401);
        }

        $data = $request->validate([
            'heartbeat_seq' => ['required', 'integer', 'min:1'],
            'current_media_id' => ['nullable', 'string', 'max:40'],
            'playback_instance_id' => ['nullable', 'string', 'max:64'],
            'metrics' => ['nullable', 'array'],
        ]);

        $outcome = DB::transaction(function () use ($session, $data): array {
            $locked = DB::table('wall_player_sessions')->where('id', (int) $session->id)->lockForUpdate()->first();
            if ($locked === null || $locked->status === 'replaced') {
                return ['accepted' => false, 'reason' => 'session_replaced', 'current_heartbeat_seq' => (int) ($locked->heartbeat_seq ?? 0)];
            }
            if ((int) $data['heartbeat_seq'] <= (int) $locked->heartbeat_seq) {
                return ['accepted' => false, 'reason' => 'stale_seq', 'current_heartbeat_seq' => (int) $locked->heartbeat_seq];
            }

            DB::table('wall_player_sessions')->where('id', (int) $locked->id)->update([
                'heartbeat_seq' => (int) $data['heartbeat_seq'],
                'last_seen_at' => now(),
                'current_media_id' => $data['current_media_id'] ?? null,
                'playback_instance_id' => $data['playback_instance_id'] ?? null,
                'status' => 'online',
                'metrics_json' => isset($data['metrics']) ? json_encode($data['metrics'], JSON_UNESCAPED_UNICODE) : $locked->metrics_json,
                'updated_at' => now(),
            ]);

            return ['accepted' => true, 'reason' => null, 'current_heartbeat_seq' => (int) $data['heartbeat_seq']];
        });

        if (!$outcome['accepted']) {
            return response()->json([
                'error' => 'stale_heartbeat_or_session',
                'reason' => $outcome['reason'],
                'current_heartbeat_seq' => $outcome['current_heartbeat_seq'],
            ], 409);
        }

        $settings = DB::table('wall_settings')->where('event_id', (int) $session->event_id)->first();
        $commands = DB::table('wall_commands')
            ->where('event_id', (int) $session->event_id)
            ->where('player_id', (string) $session->player_id)
            ->where('status', 'accepted')
            ->where('expires_at', '>', now())
            ->orderBy('id')
            ->get(['command_id', 'action', 'payload_json', 'expected_session_id', 'expires_at'])
            ->map(static fn ($c) => [
                'command_id' => $c->command_id,
                'action' => $c->action,
                'payload' => $c->payload_json ? json_decode((string) $c->payload_json, true) : null,
                'expected_session_id' => $c->expected_session_id ? (int) $c->expected_session_id : null,
            ]);

        return response()->json([
            'ok' => true,
            'server_time' => now()->toIso8601String(),
            'settings' => $settings,
            'commands' => $commands,
        ]);
    }

    public function ackCommand(Request $request, string $commandId): JsonResponse
    {
        $session = $this->authenticateWallSession($request);
        if ($session === null) {
            return response()->json(['error' => 'unauthorized_session'], 401);
        }

        $data = $request->validate([
            'status' => ['required', 'in:acknowledged,failed'],
            'result' => ['nullable', 'array'],
        ]);

        $updated = DB::table('wall_commands')
            ->where('command_id', $commandId)
            ->where('event_id', (int) $session->event_id)
            ->where('player_id', (string) $session->player_id)
            ->where('status', 'accepted')
            ->update([
                'status' => $data['status'],
                'acknowledged_at' => now(),
                'result_json' => isset($data['result']) ? json_encode($data['result'], JSON_UNESCAPED_UNICODE) : null,
                'updated_at' => now(),
            ]);

        return response()->json(['ok' => true, 'updated' => $updated === 1]);
    }

    public function adminSnapshot(): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $settings = DB::table('wall_settings')->where('event_id', $event->id)->first();
        $sessions = DB::table('wall_player_sessions')
            ->where('event_id', $event->id)
            ->where('status', '!=', 'replaced')
            ->orderByDesc('last_seen_at')
            ->limit(5)
            ->get()
            ->map(function ($s) {
                $ageSec = max(0, (int) now()->diffInSeconds($s->last_seen_at, true));
                $health = $ageSec > (int) config('aniver.wall.heartbeat_offline_seconds', 90)
                    ? 'offline'
                    : ($ageSec > (int) config('aniver.wall.heartbeat_degraded_seconds', 45) ? 'degraded' : 'online');

                return [
                    'session_id' => (int) $s->id,
                    'wall_id' => $s->wall_id,
                    'player_id' => $s->player_id,
                    'session_epoch' => (int) $s->session_epoch,
                    'heartbeat_seq' => (int) $s->heartbeat_seq,
                    'last_seen_at' => TimestampFormatter::toIso8601($s->last_seen_at),
                    'age_seconds' => $ageSec,
                    'health' => $health,
                    'current_media_id' => $s->current_media_id,
                    'metrics' => $s->metrics_json ? json_decode((string) $s->metrics_json, true) : null,
                ];
            });

        $recentCommands = DB::table('wall_commands')
            ->where('event_id', $event->id)
            ->orderByDesc('id')
            ->limit(10)
            ->get(['command_id', 'player_id', 'action', 'payload_json', 'status', 'acknowledged_at', 'created_at'])
            ->map(static fn ($c) => [
                'command_id' => (string) $c->command_id,
                'player_id' => (string) $c->player_id,
                'action' => (string) $c->action,
                'payload' => $c->payload_json ? json_decode((string) $c->payload_json, true) : null,
                'status' => (string) $c->status,
                'acknowledged_at' => TimestampFormatter::toIso8601($c->acknowledged_at),
                'created_at' => TimestampFormatter::toIso8601($c->created_at),
            ])
            ->values();

        return response()->json([
            'desired' => $settings,
            'reported_sessions' => $sessions,
            'commands' => $recentCommands,
            'server_time' => now()->toIso8601String(),
        ]);
    }

    public function updateSettings(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'expected_revision' => ['nullable', 'integer', 'min:1'],
            'mode' => ['nullable', 'in:waiting,live,ended'],
            'paused' => ['nullable', 'boolean'],
            'feature_enabled' => ['nullable', 'boolean'],
            'feature_interval' => ['nullable', 'integer', 'min:1', 'max:30'],
            'feature_unit' => ['nullable', 'in:media,photo'],
            'photo_seconds' => ['nullable', 'integer', 'min:3', 'max:30'],
            'video_policy' => ['nullable', 'in:auto,muted,skip'],
        ]);

        $res = DB::transaction(function () use ($event, $request, $data): array {
            $current = DB::table('wall_settings')->where('event_id', $event->id)->lockForUpdate()->first();
            if ($current === null) {
                return ['conflict' => false, 'missing' => true];
            }
            if (isset($data['expected_revision']) && (int) $current->revision !== (int) $data['expected_revision']) {
                return ['conflict' => true, 'current' => $current];
            }

            $nextRevision = (int) $current->revision + 1;
            $updated = [
                'revision' => $nextRevision,
                'mode' => $data['mode'] ?? $current->mode,
                'paused' => array_key_exists('paused', $data) ? (bool) $data['paused'] : (bool) $current->paused,
                'feature_enabled' => array_key_exists('feature_enabled', $data) ? (bool) $data['feature_enabled'] : (bool) $current->feature_enabled,
                'feature_interval' => $data['feature_interval'] ?? (int) $current->feature_interval,
                'feature_unit' => $data['feature_unit'] ?? $current->feature_unit,
                'photo_seconds' => $data['photo_seconds'] ?? (int) $current->photo_seconds,
                'video_policy' => $data['video_policy'] ?? $current->video_policy,
                'updated_by' => (int) $request->user()->id,
                'updated_at' => now(),
            ];

            DB::table('wall_settings')->where('event_id', $event->id)->update($updated);

            $outboxId = DB::table('outbox')->insertGetId([
                'event_id' => $event->id,
                'kind' => 'wall.settings',
                'dedupe_key' => "wall.settings:{$event->id}:{$nextRevision}",
                'payload' => json_encode($updated, JSON_UNESCAPED_UNICODE),
                'state' => 'pending',
                'available_at' => now(),
                'created_at' => now(),
            ]);

            return ['conflict' => false, 'settings' => $updated, 'outbox_id' => $outboxId];
        });

        if (!empty($res['conflict'])) {
            return response()->json(['error' => 'revision_conflict', 'current' => $res['current']], 409);
        }

        try {
            $this->eventCache->invalidate((int) $event->id, (string) $event->slug);
        } catch (Throwable) {
            // Committed DB settings remain authoritative
        }

        if (!empty($res['outbox_id'])) {
            $this->deliverOutboxImmediately((int) $res['outbox_id'], (int) $event->id);
        }

        return response()->json(['settings' => $res['settings']]);
    }

    public function sendCommand(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'command_id' => ['nullable', 'string', 'max:120'],
            'player_id' => ['required', 'string', 'max:80'],
            'expected_session_id' => ['nullable', 'integer'],
            'action' => ['required', 'in:pause,resume,skip,mode,clear_cache,show_now'],
            'payload' => ['nullable', 'array'],
        ]);

        // Fail-closed validation for immediate wall display: ONLY published, approved, visible media may be shown
        if ($data['action'] === 'show_now') {
            $targetMediaId = is_string($data['payload']['media_id'] ?? null) ? trim($data['payload']['media_id']) : '';
            if ($targetMediaId === '' || strlen($targetMediaId) > 40) {
                return response()->json(['error' => 'missing_media_id'], 422);
            }
            $eligible = MediaVisibilityScope::applyPublicVisible(
                DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id'),
                $event->id
            )
                ->where('media.public_id', $targetMediaId)
                ->exists();

            if (!$eligible) {
                return response()->json(['error' => 'media_not_eligible_for_wall'], 422);
            }
            $data['payload'] = ['media_id' => $targetMediaId];
        }

        $commandId = (string) ($data['command_id'] ?? $request->header('Idempotency-Key') ?: Str::uuid()->toString());

        $out = DB::transaction(function () use ($event, $request, $data, $commandId): array {
            $existing = DB::table('wall_commands')->where('command_id', $commandId)->first();
            if ($existing !== null) {
                return ['command' => $existing, 'outbox_id' => null];
            }

            $id = DB::table('wall_commands')->insertGetId([
                'event_id' => $event->id,
                'command_id' => $commandId,
                'player_id' => $data['player_id'],
                'expected_session_id' => $data['expected_session_id'] ?? null,
                'actor_id' => (int) $request->user()->id,
                'action' => $data['action'],
                'payload_json' => isset($data['payload']) ? json_encode($data['payload'], JSON_UNESCAPED_UNICODE) : null,
                'status' => 'accepted',
                'expires_at' => now()->addSeconds(60),
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $cmd = DB::table('wall_commands')->where('id', $id)->first();
            $outboxId = DB::table('outbox')->insertGetId([
                'event_id' => $event->id,
                'kind' => 'wall.command',
                'dedupe_key' => "wall.command:{$commandId}",
                'payload' => json_encode([
                    'command_id' => $commandId,
                    'player_id' => $data['player_id'],
                    'expected_session_id' => $data['expected_session_id'] ?? null,
                    'action' => $data['action'],
                    'payload' => $data['payload'] ?? null,
                ], JSON_UNESCAPED_UNICODE),
                'state' => 'pending',
                'available_at' => now(),
                'created_at' => now(),
            ]);

            return ['command' => $cmd, 'outbox_id' => $outboxId];
        });

        if (
            ($data['expected_session_id'] ?? null) === null
            && in_array($data['action'], ['show_now', 'skip'], true)
        ) {
            $this->eventCache->setActiveWallCommand((int) $event->id, [
                'command_id' => $commandId,
                'player_id' => $data['player_id'],
                'expected_session_id' => null,
                'action' => $data['action'],
                'payload' => $data['payload'] ?? null,
                'expires_ts' => time() + 60,
            ], 60);
        }

        if ($out['outbox_id'] !== null) {
            $this->deliverOutboxImmediately((int) $out['outbox_id'], (int) $event->id);
        }

        return response()->json(['command' => $out['command']], 202);
    }

    private function deliverOutboxImmediately(int $outboxId, int $eventId): void
    {
        try {
            (new DispatchOutboxJob($outboxId))->handle($this->audit);
        } catch (Throwable) {
            // Preserve fail-safe decoupling: fallback asynchronously to worker-realtime / reconciler
            $this->dispatcher->dispatch(
                new DispatchOutboxJob($outboxId),
                'realtime',
                'realtime',
                $eventId,
            );
        }
    }

    private function authenticateWallSession(Request $request): ?object
    {
        $bearer = (string) $request->bearerToken();
        if ($bearer === '') {
            return null;
        }
        $hash = hash('sha256', $bearer);

        return DB::table('wall_player_sessions')
            ->where('token_hash', $hash)
            ->where('status', '!=', 'replaced')
            ->first();
    }
}

