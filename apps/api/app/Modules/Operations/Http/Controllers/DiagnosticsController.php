<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Controllers;

use App\Modules\Operations\Models\Event;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Throwable;

class DiagnosticsController
{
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
        foreach (['inbound', 'manual-photo', 'whatsapp-photo', 'video', 'publish', 'realtime', 'reconcile'] as $q) {
            try {
                $queues[$q] = (int) Redis::connection('default')->llen('queues:'.$q);
            } catch (Throwable) {
                $queues[$q] = -1;
            }
        }

        $counters = DB::table('event_counters')->where('event_id', $event->id)->first();
        $outboxPending = (int) DB::table('outbox')
            ->where('event_id', $event->id)
            ->whereIn('state', ['pending', 'processing'])
            ->count();
        $failedJobs = (int) DB::table('failed_jobs')->count();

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
                'by_status' => $counts,
            ],
            'counters' => [
                'last_published_seq' => (int) ($counters->last_published_seq ?? 0),
                'last_change_seq' => (int) ($counters->last_change_seq ?? 0),
                'last_feature_seq' => (int) ($counters->last_feature_seq ?? 0),
            ],
            'queues' => $queues,
            'outbox_pending' => $outboxPending,
            'failed_jobs' => $failedJobs,
            'evogo' => [
                'enabled' => (bool) config('aniver.evogo.enabled'),
                'dry_run' => (bool) config('aniver.evogo.dry_run'),
                'reaction_enabled' => (bool) config('aniver.evogo.reaction_enabled'),
            ],
        ]);
    }
}
