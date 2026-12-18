<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Controllers;

use App\Modules\Media\Support\MediaVisibilityScope;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Publication\Services\ReconcilerService;
use App\Modules\WhatsApp\EvolutionGo\EvolutionGoClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Throwable;

class DiagnosticsController
{
    public function __construct(
        private readonly ReconcilerService $reconciler,
        private readonly EvolutionGoClient $evogo,
        private readonly AuditLogService $audit,
    ) {}

    public function show(): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $counts = DB::table('media')
            ->selectRaw('processing_status, COUNT(*)::int as total')
            ->where('event_id', $event->id)
            ->whereNull('deleted_at')
            ->groupBy('processing_status')
            ->pluck('total', 'processing_status')
            ->all();

        $publicCounts = MediaVisibilityScope::publicCounts($event->id);
        $published = $publicCounts['all'];
        $featured = MediaVisibilityScope::publicCounts($event->id, true)['featured'];

        $hidden = (int) DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->where('media.event_id', $event->id)
            ->whereNull('media.deleted_at')
            ->where('media_editorial.hidden', true)
            ->count();

        $totalAll = (int) DB::table('media')
            ->where('event_id', $event->id)
            ->whereNull('deleted_at')
            ->count();

        $queues = [];
        foreach (['inbound', 'manual-photo', 'whatsapp-photo', 'video', 'publish', 'realtime', 'reconcile', 'reaction'] as $q) {
            try {
                $queues[$q] = (int) Redis::connection('default')->llen('queues:'.$q);
            } catch (Throwable) {
                $queues[$q] = -1;
            }
        }

        $reactionStates = DB::table('reaction_intents')
            ->join('inbox_messages', 'inbox_messages.id', '=', 'reaction_intents.inbox_id')
            ->where('inbox_messages.event_id', $event->id)
            ->selectRaw('reaction_intents.state, COUNT(*)::int as total')
            ->groupBy('reaction_intents.state')
            ->pluck('total', 'state')
            ->all();

        $counters = DB::table('event_counters')->where('event_id', $event->id)->first();
        $outboxPending = (int) DB::table('outbox')
            ->where('event_id', $event->id)
            ->whereIn('state', ['pending', 'processing'])
            ->count();
        $failedJobs = (int) DB::table('failed_jobs')->count();
        $schedulerLastRun = null;
        try {
            $schedulerLastRun = Cache::get('aniver:scheduler:last_reconcile_at');
        } catch (Throwable) {
            $schedulerLastRun = null;
        }

        $processing = (int) ($counts['received'] ?? 0)
            + (int) ($counts['downloading'] ?? 0)
            + (int) ($counts['queued'] ?? 0)
            + (int) ($counts['processing'] ?? 0)
            + (int) ($counts['retrying'] ?? 0);

        $failed = (int) DB::table('media')
            ->where('event_id', $event->id)
            ->whereNull('deleted_at')
            ->where(function ($q): void {
                $q->where('processing_status', 'failed')
                    ->orWhere('safety_status', 'quarantined');
            })
            ->count();

        $wallSetting = DB::table('wall_settings')->where('event_id', $event->id)->first(['mode', 'paused', 'revision']);
        $wallOnline = (int) DB::table('wall_player_sessions')
            ->where('event_id', $event->id)
            ->where('status', '!=', 'replaced')
            ->where('last_seen_at', '>=', now()->subSeconds((int) config('aniver.wall.heartbeat_degraded_seconds', 45)))
            ->count();

        $waSettings = $event->whatsappSettings();

        return response()->json([
            'event' => [
                'slug' => $event->slug,
                'state' => $event->state,
                'access_mode' => $event->access_mode,
                'manual_auto_publish' => $event->manual_auto_publish,
                'whatsapp_auto_publish' => $event->whatsapp_auto_publish,
                'quota_bytes' => $event->quota_bytes,
                'used_bytes' => $event->used_bytes,
            ],
            'media' => [
                'pending_purge' => (int) DB::table('media')->where('event_id', $event->id)->whereNotNull('deleted_at')->whereNull('purged_at')->count(),
                'total' => $totalAll,
                'published' => $published,
                'published_images' => $publicCounts['image'],
                'published_videos' => $publicCounts['video'],
                'featured' => $featured,
                'hidden' => $hidden,
                'processing' => $processing,
                'failed' => $failed,
                'by_status' => $counts,
            ],
            'wall' => [
                'mode' => (string) ($wallSetting->mode ?? 'live'),
                'paused' => (bool) ($wallSetting->paused ?? false),
                'online_sessions' => $wallOnline,
            ],
            'counters' => [
                'last_published_seq' => (int) ($counters->last_published_seq ?? 0),
                'last_change_seq' => (int) ($counters->last_change_seq ?? 0),
                'last_feature_seq' => (int) ($counters->last_feature_seq ?? 0),
            ],
            'queues' => $queues,
            'reaction_intents' => $reactionStates,
            'scheduler_last_run_at' => $schedulerLastRun,
            'outbox_pending' => $outboxPending,
            'failed_jobs' => $failedJobs,
            'evogo' => [
                'enabled' => (bool) config('aniver.evogo.enabled'),
                'dry_run' => (bool) config('aniver.evogo.dry_run'),
                'configured' => $this->evogo->isConfigured(),
                'live_outbound' => $this->evogo->isLiveOutboundAllowed(),
                'allow_from_me' => (bool) config('aniver.evogo.allow_from_me', false),
                'reaction_enabled' => $waSettings['reaction_enabled'],
                'reaction_emoji' => $waSettings['reaction_emoji'],
                'processing_reaction_enabled' => $waSettings['processing_reaction_enabled'],
                'processing_reaction_emoji' => $waSettings['processing_reaction_emoji'],
                'auto_reply_text_enabled' => $waSettings['auto_reply_text_enabled'],
            ],
        ]);
    }

    public function updateEventSettings(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'access_mode' => ['nullable', 'in:private,public_link'],
            'state' => ['nullable', 'in:draft,active,ended'],
            'manual_auto_publish' => ['nullable', 'boolean'],
            'whatsapp_auto_publish' => ['nullable', 'boolean'],
        ]);

        foreach (['access_mode', 'state', 'manual_auto_publish', 'whatsapp_auto_publish'] as $field) {
            if (array_key_exists($field, $data) && $data[$field] !== null) {
                $event->{$field} = $data[$field];
            }
        }
        $event->save();

        return response()->json([
            'ok' => true,
            'event' => [
                'slug' => $event->slug,
                'state' => $event->state,
                'access_mode' => $event->access_mode,
                'manual_auto_publish' => $event->manual_auto_publish,
                'whatsapp_auto_publish' => $event->whatsapp_auto_publish,
            ],
        ]);
    }

    public function showBranding(): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        return response()->json([
            'branding' => $event->adminBrandingProjection(),
        ]);
    }

    public function updateBranding(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'title' => ['nullable', 'string', 'max:150'],
            'subtitle' => ['nullable', 'string', 'max:180'],
            'honorees' => ['nullable', 'array', 'max:2'],
            'honorees.*.name' => ['required', 'string', 'max:80'],
            'honorees.*.age' => ['nullable', 'integer', 'min:0', 'max:130'],
            'honorees.*.accent' => ['nullable', 'in:navy,wine'],
            'starts_at' => ['nullable', 'string', 'max:64'],
            'venue_name' => ['nullable', 'string', 'max:120'],
            'venue_address' => ['nullable', 'string', 'max:240'],
            'show_date' => ['nullable', 'boolean'],
            'show_time' => ['nullable', 'boolean'],
            'show_venue' => ['nullable', 'boolean'],
            'wall_show_date' => ['nullable', 'boolean'],
            'wall_show_venue' => ['nullable', 'boolean'],
            'wall_show_qr' => ['nullable', 'boolean'],
            'copy_waiting' => ['nullable', 'string', 'max:180'],
            'copy_ended' => ['nullable', 'string', 'max:180'],
            'copy_invitation' => ['nullable', 'string', 'max:180'],
        ]);

        $cfg = is_array($event->theme_json) ? $event->theme_json : [];
        $ev = is_array($cfg['event'] ?? null) ? $cfg['event'] : [];
        $pres = is_array($cfg['presentation'] ?? null) ? $cfg['presentation'] : [];
        $presGal = is_array($pres['gallery'] ?? null) ? $pres['gallery'] : [];
        $presWall = is_array($pres['wall'] ?? null) ? $pres['wall'] : [];
        $copy = is_array($cfg['copy'] ?? null) ? $cfg['copy'] : [];
        $venue = is_array($ev['venue'] ?? null) ? $ev['venue'] : [];

        if (isset($data['title']) && trim($data['title']) !== '') {
            $cleanTitle = trim($data['title']);
            $ev['title'] = $cleanTitle;
            $event->name = $cleanTitle;
        }
        if (array_key_exists('subtitle', $data) && $data['subtitle'] !== null) {
            $presGal['subtitle'] = trim($data['subtitle']);
        }
        if (isset($data['honorees'])) {
            $normalized = [];
            foreach (array_values($data['honorees']) as $idx => $h) {
                $name = trim((string) ($h['name'] ?? ''));
                if ($name === '') {
                    continue;
                }
                $normalized[] = [
                    'name' => mb_substr($name, 0, 80),
                    'age' => isset($h['age']) && $h['age'] !== '' ? (int) $h['age'] : null,
                    'accent' => in_array($h['accent'] ?? '', ['navy', 'wine'], true)
                        ? $h['accent']
                        : ($idx === 0 ? 'navy' : 'wine'),
                ];
            }
            $ev['honorees'] = $normalized;
        }
        if (array_key_exists('starts_at', $data)) {
            $ev['startsAt'] = is_string($data['starts_at']) && trim($data['starts_at']) !== ''
                ? trim($data['starts_at'])
                : null;
        }
        if (array_key_exists('venue_name', $data)) {
            $venue['name'] = is_string($data['venue_name']) && trim($data['venue_name']) !== ''
                ? trim($data['venue_name'])
                : null;
        }
        if (array_key_exists('venue_address', $data)) {
            $venue['address'] = is_string($data['venue_address']) && trim($data['venue_address']) !== ''
                ? trim($data['venue_address'])
                : null;
        }
        if (array_key_exists('show_date', $data) && $data['show_date'] !== null) {
            $presGal['showDate'] = (bool) $data['show_date'];
        }
        if (array_key_exists('show_time', $data) && $data['show_time'] !== null) {
            $presGal['showTime'] = (bool) $data['show_time'];
        }
        if (array_key_exists('show_venue', $data) && $data['show_venue'] !== null) {
            $presGal['showVenue'] = (bool) $data['show_venue'];
        }
        if (array_key_exists('wall_show_date', $data) && $data['wall_show_date'] !== null) {
            $presWall['showDate'] = (bool) $data['wall_show_date'];
        }
        if (array_key_exists('wall_show_venue', $data) && $data['wall_show_venue'] !== null) {
            $presWall['showVenue'] = (bool) $data['wall_show_venue'];
        }
        if (array_key_exists('wall_show_qr', $data) && $data['wall_show_qr'] !== null) {
            $presWall['showQr'] = (bool) $data['wall_show_qr'];
        }
        if (array_key_exists('copy_waiting', $data) && $data['copy_waiting'] !== null) {
            $copy['waiting'] = trim($data['copy_waiting']);
        }
        if (array_key_exists('copy_ended', $data) && $data['copy_ended'] !== null) {
            $copy['ended'] = trim($data['copy_ended']);
        }
        if (array_key_exists('copy_invitation', $data) && $data['copy_invitation'] !== null) {
            $copy['invitationNote'] = trim($data['copy_invitation']);
        }

        $ev['venue'] = $venue;
        $pres['gallery'] = $presGal;
        $pres['wall'] = $presWall;
        $cfg['event'] = $ev;
        $cfg['presentation'] = $pres;
        $cfg['copy'] = $copy;

        $event->theme_json = $cfg;
        $event->branding_revision = (int) ($event->branding_revision ?? 0) + 1;
        $event->save();

        $this->audit->record('branding', 'updated', 'info', [
            'branding_revision' => $event->branding_revision,
            'honorees_count' => count($ev['honorees'] ?? []),
            'show_date' => $presGal['showDate'] ?? true,
            'show_venue' => $presGal['showVenue'] ?? false,
            'wall_show_qr' => $presWall['showQr'] ?? true,
        ], (int) $event->id, actorId: (int) $request->user()->id);

        return response()->json([
            'ok' => true,
            'branding' => $event->adminBrandingProjection(),
        ]);
    }

    public function triggerReconcile(): JsonResponse
    {
        $stats = $this->reconciler->runOnce();

        return response()->json([
            'ok' => true,
            'stats' => $stats,
            'ran_at' => now()->toIso8601String(),
        ]);
    }
}

