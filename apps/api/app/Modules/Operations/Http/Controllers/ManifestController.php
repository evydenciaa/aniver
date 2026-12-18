<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Controllers;

use App\Modules\Operations\Models\Event;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class ManifestController
{
    public function show(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $authorized = $event->access_mode === 'public_link' || ($request->user()?->active === true);
        $wall = DB::table('wall_settings')->where('event_id', $event->id)->first();
        $cfg = is_array($event->theme_json) ? $event->theme_json : [];

        return response()->json([
            'mode' => (string) config('aniver.mode'),
            'environment' => (string) config('aniver.environment'),
            'access_mode' => $event->access_mode,
            'authorized' => $authorized,
            'branding_revision' => $event->branding_revision,
            'event' => $event->publicProjection(),
            'theme' => is_array($cfg['theme'] ?? null) ? $cfg['theme'] : ['preset' => 'royal-duo', 'locale' => 'pt-BR'],
            'copy' => is_array($cfg['copy'] ?? null) ? $cfg['copy'] : [],
            'wall' => [
                'mode' => $wall->mode ?? 'live',
                'paused' => (bool) ($wall->paused ?? false),
                'feature_enabled' => (bool) ($wall->feature_enabled ?? true),
                'feature_interval' => (int) ($wall->feature_interval ?? 10),
                'feature_unit' => $wall->feature_unit ?? 'media',
                'photo_seconds' => (int) ($wall->photo_seconds ?? 6),
                'video_policy' => $wall->video_policy ?? 'muted',
                'revision' => (int) ($wall->revision ?? 1),
            ],
            'realtime' => [
                'driver' => (string) config('broadcasting.default'),
                'key' => (string) config('broadcasting.connections.reverb.key'),
                'channel' => 'event.'.$event->slug,
            ],
        ]);
    }
}
