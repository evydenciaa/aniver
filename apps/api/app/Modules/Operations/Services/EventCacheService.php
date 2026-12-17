<?php
declare(strict_types=1);

namespace App\Modules\Operations\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Short-TTL Redis metadata & version cache for high-concurrency public read paths.
 * Synchronously invalidated on every commit that mutates event settings, media,
 * editorial visibility, or wall settings — preserving strict fail-closed access.
 */
class EventCacheService
{
    private const META_TTL = 10;
    private const VER_TTL = 10;

    /**
     * @return array{id:int,slug:string,name:string,state:string,access_mode:string,branding_revision:int,theme_json:array,wm:int,wall_rev:int}|null
     */
    public function currentMeta(): ?array
    {
        $slug = (string) config('aniver.event_slug', 'aniver-2026');
        $key = "aniver:ev_meta:{$slug}";

        $cached = Cache::get($key);
        if (is_array($cached) && isset($cached['id'], $cached['access_mode'], $cached['wm'], $cached['wall_rev'])) {
            return $cached;
        }

        $row = DB::table('events')
            ->leftJoin('event_counters', 'event_counters.event_id', '=', 'events.id')
            ->leftJoin('wall_settings', 'wall_settings.event_id', '=', 'events.id')
            ->where('events.slug', $slug)
            ->select([
                'events.id',
                'events.slug',
                'events.name',
                'events.state',
                'events.access_mode',
                'events.branding_revision',
                'events.theme_json',
                'event_counters.last_change_seq as wm',
                'wall_settings.revision as wall_rev',
            ])
            ->first()
            ?? DB::table('events')
                ->leftJoin('event_counters', 'event_counters.event_id', '=', 'events.id')
                ->leftJoin('wall_settings', 'wall_settings.event_id', '=', 'events.id')
                ->orderBy('events.id')
                ->select([
                    'events.id',
                    'events.slug',
                    'events.name',
                    'events.state',
                    'events.access_mode',
                    'events.branding_revision',
                    'events.theme_json',
                    'event_counters.last_change_seq as wm',
                    'wall_settings.revision as wall_rev',
                ])
                ->first();

        if ($row === null) {
            return null;
        }

        $theme = [];
        if (is_string($row->theme_json) && $row->theme_json !== '') {
            $decoded = json_decode($row->theme_json, true);
            if (is_array($decoded)) {
                $theme = $decoded;
            }
        }

        $meta = [
            'id' => (int) $row->id,
            'slug' => (string) $row->slug,
            'name' => (string) $row->name,
            'state' => (string) $row->state,
            'access_mode' => (string) $row->access_mode,
            'branding_revision' => (int) ($row->branding_revision ?? 0),
            'theme_json' => $theme,
            'wm' => (int) ($row->wm ?? 0),
            'wall_rev' => (int) ($row->wall_rev ?? 1),
        ];

        Cache::put($key, $meta, self::META_TTL);

        return $meta;
    }

    /**
     * @return array{wm:int,wall_rev:int}
     */
    public function versions(int $eventId): array
    {
        $key = "aniver:ev_ver:{$eventId}";
        $cached = Cache::get($key);
        if (is_array($cached) && isset($cached['wm'], $cached['wall_rev'])) {
            return [
                'wm' => (int) $cached['wm'],
                'wall_rev' => (int) $cached['wall_rev'],
            ];
        }

        $wm = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_change_seq') ?? 0);
        $wallRev = (int) (DB::table('wall_settings')->where('event_id', $eventId)->value('revision') ?? 1);

        $versions = ['wm' => $wm, 'wall_rev' => $wallRev];
        Cache::put($key, $versions, self::VER_TTL);

        return $versions;
    }

    public function invalidate(?int $eventId = null, ?string $slug = null): void
    {
        $configuredSlug = (string) config('aniver.event_slug', 'aniver-2026');
        Cache::forget("aniver:ev_meta:{$configuredSlug}");
        if ($slug !== null && $slug !== '' && $slug !== $configuredSlug) {
            Cache::forget("aniver:ev_meta:{$slug}");
        }
        if ($eventId !== null && $eventId > 0) {
            Cache::forget("aniver:ev_ver:{$eventId}");
        }
    }
}
