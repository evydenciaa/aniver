<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Controllers;

use App\Modules\Operations\Models\Event;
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
            ->groupBy('processing_status')
            ->pluck('total', 'processing_status')
            ->all();

        $published = (int) DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->where('media.event_id', $event->id)
            ->whereNotNull('media.first_published_at')
            ->where('media.processing_status', 'ready')
            ->where('media.safety_status', 'approved')
            ->where('media_editorial.hidden', false)
            ->count();

        $hidden = (int) DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->where('media.event_id', $event->id)
            ->where('media_editorial.hidden', true)
            ->count();

        $featured = (int) DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->where('media.event_id', $event->id)
            ->where('media_editorial.featured', true)
            ->where('media_editorial.hidden', false)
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
                'published' => $published,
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
