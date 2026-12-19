<?php
declare(strict_types=1);

namespace App\Modules\Presentations\Http\Controllers;

use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\EventCacheService;
use App\Modules\Presentations\Services\PresentationService;
use App\Modules\WhatsApp\EvolutionGo\Contract;
use App\Modules\WhatsApp\EvolutionGo\EvolutionGoClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;
use Symfony\Component\HttpFoundation\Response;

/**
 * Public read-only wall presentation queue, paired-TV playback confirmation endpoints,
 * and authenticated Admin/Operator presentation management endpoints.
 */
class PresentationController
{
    public function __construct(
        private readonly PresentationService $presentations,
        private readonly EventCacheService $eventCache,
        private readonly EvolutionGoClient $evogo,
        private readonly AuditLogService $audit,
    ) {}

    /**
     * The official TV reads the active queue through the existing wall route.
     * Never exposed to the guest gallery feed; omits all private phone/JID/inbox metadata.
     */
    public function publicQueue(Request $request): Response
    {
        $event = $request->attributes->get('aniver.event_meta');
        if (!is_array($event)) {
            $event = $this->eventCache->currentMeta();
        }
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $eventId = (int) $event['id'];
        $presRev = isset($event['pres_rev'])
            ? (int) $event['pres_rev']
            : (int) ($this->eventCache->versions($eventId)['pres_rev'] ?? 0);

        $session = $this->authenticateWallSession($request);
        if ($session === null || (int) $session->event_id !== $eventId) {
            return response()->json([
                'presentation_rev' => $presRev,
                'items' => [],
                'displaying' => [],
            ], 200, ['Cache-Control' => 'private, no-store', 'Vary' => 'Authorization']);
        }

        $etag = "W/\"wp192-{$eventId}-{$presRev}\"";
        if ($request->headers->get('If-None-Match') === $etag) {
            return response('', 304, [
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
                'Vary' => 'Authorization',
            ]);
        }

        $cacheKey = "wall_pres192_json:{$eventId}:{$presRev}";
        $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));

        $jsonBody = $this->eventCache->getRaw($cacheKey);
        if ($jsonBody === null) {
            $epochBefore = $this->eventCache->epochForSlug($slug);
            $actualRev = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_presentation_rev') ?? 0);
            $eventModel = Event::query()->find($eventId);
            $presSettings = $eventModel?->presentationSettings();
            $items = $this->presentations->buildPublicActiveQueue($eventId);
            $displaying = $this->presentations->buildPublicDisplayingList($eventId);
            $payload = [
                'presentation_rev' => $actualRev,
                'server_time' => now()->toIso8601String(),
                'items' => $items,
                'displaying' => $displaying,
                'display_options' => [
                    'show_timer' => (bool) ($presSettings['show_timer_on_wall'] ?? false),
                    'show_progress' => (bool) ($presSettings['show_progress_on_wall'] ?? false),
                ],
            ];
            $jsonBody = (string) json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $etag = "W/\"wp192-{$eventId}-{$actualRev}\"";
            if ($actualRev === $presRev) {
                $this->eventCache->putRawIfFresh($cacheKey, $slug, $epochBefore, $jsonBody, 60);
            }
        }

        return response($jsonBody, 200, [
            'Content-Type' => 'application/json',
            'ETag' => $etag,
            'Cache-Control' => 'private, no-cache',
            'Vary' => 'Authorization',
        ]);
    }

    /**
     * Paired official TV confirms start of presentation playback (idempotent by playback_id).
     * Strictly rejects unpaired browsers and anonymous callers with 401.
     */
    public function pairedStarted(Request $request, string $publicId): JsonResponse
    {
        $session = $this->authenticateWallSession($request);
        if ($session === null) {
            return response()->json(['error' => 'unauthorized_wall_session'], 401);
        }

        $data = $request->validate([
            'playback_id' => ['required', 'string', 'min:8', 'max:80'],
            'metrics' => ['nullable', 'array'],
            'metrics.arrival_to_visible_ms' => ['nullable', 'integer', 'min:0', 'max:600000'],
            'metrics.cache_hit' => ['nullable', 'boolean'],
        ]);

        try {
            $res = $this->presentations->confirmPlaybackEvent(
                (int) $session->event_id,
                (int) $session->id,
                $publicId,
                $data['playback_id'],
                'started',
                null,
                null,
                is_array($data['metrics'] ?? null) ? $data['metrics'] : [],
            );

            return response()->json(['ok' => true] + $res);
        } catch (RuntimeException $e) {
            return response()->json(['error' => $e->getMessage()], $this->httpStatusFor($e));
        }
    }

    /**
     * Paired official TV confirms completion/skip/interruption/failure of presentation playback (idempotent by playback_id).
     * Strictly rejects unpaired browsers and anonymous callers with 401.
     */
    public function pairedCompleted(Request $request, string $publicId): JsonResponse
    {
        $session = $this->authenticateWallSession($request);
        if ($session === null) {
            return response()->json(['error' => 'unauthorized_wall_session'], 401);
        }

        $data = $request->validate([
            'playback_id' => ['required', 'string', 'min:8', 'max:80'],
            'visible_ms' => ['nullable', 'integer', 'min:0', 'max:600000'],
            'exit_reason' => ['nullable', 'in:completed,skipped,interrupted,failed'],
            'reason' => ['nullable', 'string', 'max:64'],
            'metrics' => ['nullable', 'array'],
            'metrics.arrival_to_visible_ms' => ['nullable', 'integer', 'min:0', 'max:600000'],
            'metrics.overhold_ms' => ['nullable', 'integer', 'min:0', 'max:600000'],
            'metrics.transition_ms' => ['nullable', 'integer', 'min:0', 'max:600000'],
            'metrics.fallback_used' => ['nullable', 'boolean'],
            'metrics.cache_hit' => ['nullable', 'boolean'],
        ]);

        $eventType = (string) ($data['exit_reason'] ?? 'completed');

        try {
            $res = $this->presentations->confirmPlaybackEvent(
                (int) $session->event_id,
                (int) $session->id,
                $publicId,
                $data['playback_id'],
                $eventType,
                isset($data['visible_ms']) ? (int) $data['visible_ms'] : null,
                isset($data['reason']) ? (string) $data['reason'] : null,
                is_array($data['metrics'] ?? null) ? $data['metrics'] : [],
            );

            return response()->json(['ok' => true] + $res);
        } catch (RuntimeException $e) {
            return response()->json(['error' => $e->getMessage()], $this->httpStatusFor($e));
        }
    }

    public function adminIndex(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $state = (string) $request->query('state', 'all');
        $kind = (string) $request->query('kind', 'all');
        $limit = max(1, min(100, (int) $request->query('limit', 60)));

        $list = $this->presentations->listForAdmin((int) $event->id, $state, $kind, $limit);
        $presRev = (int) (DB::table('event_counters')->where('event_id', $event->id)->value('last_presentation_rev') ?? 0);

        $latestSession = $this->officialSessions()
            ->where('event_id', $event->id)
            ->orderByDesc('session_epoch')
            ->first(['id', 'player_id', 'heartbeat_seq', 'last_seen_at']);

        $officialTv = null;
        if ($latestSession !== null) {
            $ageSec = max(0, (int) now()->diffInSeconds($latestSession->last_seen_at, true));
            $health = (int) $latestSession->heartbeat_seq === 0 || $ageSec > (int) config('aniver.wall.heartbeat_offline_seconds', 90)
                ? 'offline'
                : ($ageSec > (int) config('aniver.wall.heartbeat_degraded_seconds', 45) ? 'degraded' : 'online');
            $officialTv = [
                'session_id' => (int) $latestSession->id,
                'player_id' => (string) $latestSession->player_id,
                'heartbeat_seq' => (int) $latestSession->heartbeat_seq,
                'age_seconds' => $ageSec,
                'health' => $health,
                'online' => $health === 'online',
            ];
        }

        return response()->json([
            'presentation_rev' => $presRev,
            'items' => $list['items'],
            'counts' => $list['counts'],
            'settings' => $event->adminPresentationSettings(),
            'official_tv' => $officialTv,
        ]);
    }

    public function adminStore(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'kind' => ['required', 'in:text_notice,image_caption'],
            'text' => ['required', 'string', 'max:2000'],
            'duration_seconds' => ['nullable', 'integer', 'min:1', 'max:120'],
            'parse_prefix' => ['nullable', 'boolean'],
            'visual_style' => ['nullable', 'in:royal_gold,navy_velvet,wine_gala'],
            'display_mode' => ['nullable', 'in:next_transition,show_now'],
            'media_id' => ['nullable', 'string', 'max:40'],
            'operation_id' => ['nullable', 'string', 'max:120'],
        ]);

        $actorId = (int) $request->user()->id;
        $opId = (string) ($request->header('Idempotency-Key') ?: ($data['operation_id'] ?? Str::uuid()->toString()));

        try {
            $res = $this->presentations->createFromAdmin($event, $actorId, $opId, $data);

            return response()->json([
                'ok' => true,
                'replayed' => $res['replayed'],
                'presentation' => $res['presentation'],
            ], $res['replayed'] ? 200 : 201);
        } catch (RuntimeException $e) {
            return response()->json(['error' => $e->getMessage()], $this->httpStatusFor($e));
        }
    }

    public function adminCancel(Request $request, string $publicId): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'expected_revision' => ['nullable', 'integer', 'min:1'],
        ]);

        try {
            $item = $this->presentations->cancel(
                (int) $event->id,
                $publicId,
                (int) $request->user()->id,
                isset($data['expected_revision']) ? (int) $data['expected_revision'] : null,
            );

            return response()->json(['ok' => true, 'presentation' => $item]);
        } catch (RuntimeException $e) {
            return response()->json(['error' => $e->getMessage()], $this->httpStatusFor($e));
        }
    }

    public function adminRequeue(Request $request, string $publicId): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'display_mode' => ['nullable', 'in:next_transition,show_now'],
            'operation_id' => ['nullable', 'string', 'max:120'],
        ]);

        $actorId = (int) $request->user()->id;
        $opId = (string) ($request->header('Idempotency-Key') ?: ($data['operation_id'] ?? Str::uuid()->toString()));

        try {
            $res = $this->presentations->requeue(
                $event,
                $publicId,
                $actorId,
                $opId,
                (string) ($data['display_mode'] ?? 'next_transition'),
            );

            return response()->json([
                'ok' => true,
                'replayed' => $res['replayed'],
                'presentation' => $res['presentation'],
            ], $res['replayed'] ? 200 : 201);
        } catch (RuntimeException $e) {
            return response()->json(['error' => $e->getMessage()], $this->httpStatusFor($e));
        }
    }

    /**
     * Admin-only WhatsApp presentation feature flag & authorized phone configuration.
     */
    public function adminUpdateSettings(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'whatsapp_enabled' => ['nullable', 'boolean'],
            'authorized_phone' => ['nullable', 'string', 'max:32'],
            'authorized_lids' => ['nullable', 'array', 'max:4'],
            'authorized_lids.*' => ['string', 'regex:/^[0-9]+@lid$/'],
            'default_ttl_minutes' => ['nullable', 'integer', 'min:5', 'max:1440'],
            'default_duration_seconds' => ['nullable', 'integer', 'min:1', 'max:120'],
            'show_timer_on_wall' => ['nullable', 'boolean'],
            'show_progress_on_wall' => ['nullable', 'boolean'],
        ]);

        $cfg = is_array($event->theme_json) ? $event->theme_json : [];
        $wp = is_array($cfg['wall_presentations'] ?? null) ? $cfg['wall_presentations'] : [];
        $oldPhone = (string) ($event->presentationSettings()['authorized_phone'] ?? '');

        if (array_key_exists('whatsapp_enabled', $data) && $data['whatsapp_enabled'] !== null) {
            $wp['whatsapp_enabled'] = (bool) $data['whatsapp_enabled'];
        }
        if (array_key_exists('authorized_phone', $data) && $data['authorized_phone'] !== null) {
            $digits = Contract::normalizePhoneDigits($data['authorized_phone']);
            if ($digits !== '' && (strlen($digits) < 10 || strlen($digits) > 15)) {
                return response()->json(['error' => 'invalid_authorized_phone'], 422);
            }
            $wp['authorized_phone'] = $digits;
            if ($digits !== $oldPhone) {
                // Reset previously verified LIDs when phone changes (fail-closed until re-synced)
                $wp['authorized_lids'] = [];
                $wp['identity_synced_at'] = null;
            }
        }
        if (array_key_exists('authorized_lids', $data) && is_array($data['authorized_lids'])) {
            $wp['authorized_lids'] = array_values(array_unique($data['authorized_lids']));
        }
        if (array_key_exists('default_ttl_minutes', $data) && $data['default_ttl_minutes'] !== null) {
            $wp['default_ttl_minutes'] = (int) $data['default_ttl_minutes'];
        }
        if (array_key_exists('default_duration_seconds', $data) && $data['default_duration_seconds'] !== null) {
            $wp['default_duration_seconds'] = (int) $data['default_duration_seconds'];
        }
        $displayOptsChanged = false;
        if (array_key_exists('show_timer_on_wall', $data) && $data['show_timer_on_wall'] !== null) {
            $wp['show_timer_on_wall'] = (bool) $data['show_timer_on_wall'];
            $displayOptsChanged = true;
        }
        if (array_key_exists('show_progress_on_wall', $data) && $data['show_progress_on_wall'] !== null) {
            $wp['show_progress_on_wall'] = (bool) $data['show_progress_on_wall'];
            $displayOptsChanged = true;
        }

        $cfg['wall_presentations'] = $wp;
        $event->theme_json = $cfg;
        $event->save();

        if ($displayOptsChanged) {
            $outboxId = DB::transaction(function () use ($event): ?int {
                $counter = DB::table('event_counters')->where('event_id', $event->id)->lockForUpdate()->first();
                if ($counter === null) {
                    return null;
                }
                $nextRev = (int) ($counter->last_presentation_rev ?? 0) + 1;
                DB::table('event_counters')->where('event_id', $event->id)->update([
                    'last_presentation_rev' => $nextRev,
                    'updated_at' => now(),
                ]);

                return (int) DB::table('outbox')->insertGetId([
                    'event_id' => $event->id,
                    'kind' => 'wall.presentations',
                    'dedupe_key' => "wall.presentations:{$event->id}:{$nextRev}",
                    'payload' => json_encode([
                        'presentation_rev' => $nextRev,
                        'action' => 'settings_updated',
                        'presentation_id' => 'settings',
                        'immediate' => false,
                    ], JSON_UNESCAPED_UNICODE),
                    'state' => 'pending',
                    'available_at' => now(),
                    'created_at' => now(),
                ]);
            }, 5);
            $this->presentations->afterPresentationCommit((int) $event->id, (string) $event->slug, $outboxId);
        }

        if ($oldPhone !== '') {
            $this->eventCache->clearCachedAuthorizedLids((int) $event->id, $oldPhone);
        }
        $newPhone = (string) ($event->presentationSettings()['authorized_phone'] ?? '');
        if ($newPhone !== '') {
            $this->eventCache->clearCachedAuthorizedLids((int) $event->id, $newPhone);
        }

        $sanitized = $event->adminPresentationSettings();
        $this->audit->record('presentation', 'settings_updated', 'info', [
            'whatsapp_enabled' => $sanitized['whatsapp_enabled'],
            'authorized_phone_configured' => $sanitized['authorized_phone_configured'],
            'authorized_lids_count' => $sanitized['authorized_lids_count'],
            'default_duration_seconds' => $sanitized['default_duration_seconds'],
        ], (int) $event->id, actorId: (int) $request->user()->id);

        return response()->json([
            'ok' => true,
            'settings' => $sanitized,
        ]);
    }

    /**
     * Admin-only read-only sync against Evolution Go POST /group/info to map the configured authorized phone to its verified @lid.
     */
    public function adminSyncWhatsAppIdentity(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $settings = $event->presentationSettings();
        if ($settings['authorized_phone'] === '') {
            return response()->json(['error' => 'authorized_phone_not_configured'], 422);
        }

        $lookup = $this->evogo->resolveAuthorizedLidsForPhone($settings['authorized_phone']);
        if (!$lookup['ok']) {
            return response()->json([
                'ok' => false,
                'error' => $lookup['error'] ?? 'sync_failed',
                'settings' => $event->adminPresentationSettings(),
            ], 502);
        }

        $cfg = is_array($event->theme_json) ? $event->theme_json : [];
        $wp = is_array($cfg['wall_presentations'] ?? null) ? $cfg['wall_presentations'] : [];
        $mergedLids = array_values(array_unique(array_merge(
            is_array($wp['authorized_lids'] ?? null) ? $wp['authorized_lids'] : [],
            $lookup['lids'],
        )));
        $wp['authorized_lids'] = $mergedLids;
        $wp['identity_synced_at'] = now()->toIso8601String();
        $cfg['wall_presentations'] = $wp;
        $event->theme_json = $cfg;
        $event->save();

        $this->eventCache->setCachedAuthorizedLids((int) $event->id, $settings['authorized_phone'], $mergedLids, 900);
        $this->audit->record('presentation', 'whatsapp_identity_synced', 'info', [
            'resolved_lids_count' => count($lookup['lids']),
            'total_lids_count' => count($mergedLids),
        ], (int) $event->id, actorId: (int) $request->user()->id);

        return response()->json([
            'ok' => true,
            'resolved_count' => count($lookup['lids']),
            'settings' => $event->adminPresentationSettings(),
        ]);
    }

    private function authenticateWallSession(Request $request): ?object
    {
        $bearer = (string) $request->bearerToken();
        if ($bearer === '') {
            return null;
        }
        $hash = hash('sha256', $bearer);

        return $this->officialSessions()->where('token_hash', $hash)->first();
    }

    private function officialSessions(): Builder
    {
        return DB::table('wall_player_sessions')
            ->where('wall_id', 'main')
            ->where('player_id', 'tv-main')
            ->where('status', '!=', 'replaced');
    }

    private function httpStatusFor(RuntimeException $e): int
    {
        $code = (int) $e->getCode();

        return in_array($code, [400, 401, 403, 404, 409, 422, 503], true) ? $code : 422;
    }
}
