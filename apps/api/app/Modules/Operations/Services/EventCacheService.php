<?php
declare(strict_types=1);

namespace App\Modules\Operations\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Short-TTL Redis metadata & version cache for high-concurrency public read paths.
 * Protected against stale cache repopulation via monotonic invalidation epochs
 * and atomic Redis Lua CAS version checks (wm, wall_rev, branding_revision).
 */
class EventCacheService
{
    private const META_TTL = 60;
    private const VER_TTL = 60;

    private const LUA_CAS_META = <<<'LUA'
local curEpoch = tonumber(redis.call('GET', KEYS[1]) or '0')
if curEpoch ~= tonumber(ARGV[1]) then
  return 0
end
local existing = redis.call('GET', KEYS[2])
if existing then
  local ok, parsed = pcall(cjson.decode, existing)
  if ok and type(parsed) == 'table' then
    local oldWm = tonumber(parsed.wm or 0)
    local oldWall = tonumber(parsed.wall_rev or 0)
    local oldBrand = tonumber(parsed.branding_revision or 0)
    if oldWm > tonumber(ARGV[3]) or oldWall > tonumber(ARGV[4]) or oldBrand > tonumber(ARGV[5]) then
      return 0
    end
  end
end
redis.call('SET', KEYS[2], ARGV[2], 'EX', tonumber(ARGV[6]))
return 1
LUA;

    private const LUA_CAS_SIMPLE = <<<'LUA'
local curEpoch = tonumber(redis.call('GET', KEYS[1]) or '0')
if curEpoch ~= tonumber(ARGV[1]) then
  return 0
end
redis.call('SET', KEYS[2], ARGV[2], 'EX', tonumber(ARGV[3]))
return 1
LUA;

    private const LUA_INVALIDATE = <<<'LUA'
redis.call('INCR', KEYS[1])
redis.call('DEL', KEYS[2])
return 1
LUA;

    /**
     * @return array{id:int,slug:string,name:string,state:string,access_mode:string,branding_revision:int,theme_json:array,wm:int,wall_rev:int}|null
     */
    public function currentMeta(): ?array
    {
        $slug = (string) config('aniver.event_slug', 'aniver-2026');
        $metaKey = "ev_meta_v2:{$slug}";
        $epochKey = "ev_epoch:{$slug}";

        $cached = $this->readJson($metaKey);
        if (is_array($cached) && isset($cached['id'], $cached['access_mode'], $cached['wm'], $cached['wall_rev'])) {
            return $cached;
        }

        $epochBefore = $this->readEpoch($epochKey);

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

        $this->writeMetaIfFresh($metaKey, $epochKey, $epochBefore, $meta, self::META_TTL);

        return $meta;
    }

    /**
     * @return array{wm:int,wall_rev:int}
     */
    public function versions(int $eventId): array
    {
        $verKey = "ev_ver_v2:{$eventId}";
        $epochKey = "ev_ver_epoch:{$eventId}";
        $cached = $this->readJson($verKey);
        if (is_array($cached) && isset($cached['wm'], $cached['wall_rev'])) {
            return [
                'wm' => (int) $cached['wm'],
                'wall_rev' => (int) $cached['wall_rev'],
            ];
        }

        $epochBefore = $this->readEpoch($epochKey);

        $wm = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_change_seq') ?? 0);
        $wallRev = (int) (DB::table('wall_settings')->where('event_id', $eventId)->value('revision') ?? 1);

        $versions = ['wm' => $wm, 'wall_rev' => $wallRev, 'branding_revision' => 0];
        $this->writeMetaIfFresh($verKey, $epochKey, $epochBefore, $versions, self::VER_TTL);

        return ['wm' => $wm, 'wall_rev' => $wallRev];
    }

    public function epochForSlug(?string $slug = null): int
    {
        $target = ($slug !== null && $slug !== '') ? $slug : (string) config('aniver.event_slug', 'aniver-2026');

        return $this->readEpoch("ev_epoch:{$target}");
    }

    public function getRaw(string $key): ?string
    {
        if ($this->useRedisLua()) {
            try {
                $val = $this->redisConn()->get($key);

                return is_string($val) ? $val : null;
            } catch (Throwable) {
                return null;
            }
        }

        $val = Cache::get($key);

        return is_string($val) ? $val : null;
    }

    /**
     * Atomically cache a pre-encoded JSON snapshot ONLY if the event invalidation epoch
     * has not advanced since before the SQL snapshot query began.
     */
    public function putRawIfFresh(string $key, string $slug, int $epochBefore, string $jsonBody, int $ttl = 60): bool
    {
        $epochKey = "ev_epoch:{$slug}";
        if ($this->useRedisLua()) {
            try {
                $written = (int) $this->redisConn()->eval(
                    self::LUA_CAS_SIMPLE,
                    2,
                    $epochKey,
                    $key,
                    $epochBefore,
                    $jsonBody,
                    $ttl
                );

                return $written === 1;
            } catch (Throwable) {
                return false;
            }
        }

        if ($this->readEpoch($epochKey) !== $epochBefore) {
            return false;
        }
        Cache::put($key, $jsonBody, $ttl);

        return true;
    }

    /**
     * Public CAS helper exposed for concurrency regression tests and guarded callers.
     */
    public function writeMetaIfFresh(string $metaKey, string $epochKey, int $epochBefore, array $meta, int $ttl = self::META_TTL): bool
    {
        $encoded = (string) json_encode($meta, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($this->useRedisLua()) {
            try {
                $written = (int) $this->redisConn()->eval(
                    self::LUA_CAS_META,
                    2,
                    $epochKey,
                    $metaKey,
                    $epochBefore,
                    $encoded,
                    (int) ($meta['wm'] ?? 0),
                    (int) ($meta['wall_rev'] ?? 0),
                    (int) ($meta['branding_revision'] ?? 0),
                    $ttl
                );

                return $written === 1;
            } catch (Throwable) {
                return false;
            }
        }

        if ($this->readEpoch($epochKey) !== $epochBefore) {
            return false;
        }
        $existing = Cache::get($metaKey);
        if (is_array($existing)) {
            if (
                (int) ($existing['wm'] ?? 0) > (int) ($meta['wm'] ?? 0)
                || (int) ($existing['wall_rev'] ?? 0) > (int) ($meta['wall_rev'] ?? 0)
                || (int) ($existing['branding_revision'] ?? 0) > (int) ($meta['branding_revision'] ?? 0)
            ) {
                return false;
            }
        }
        Cache::put($metaKey, $meta, $ttl);

        return true;
    }

    public function invalidate(?int $eventId = null, ?string $slug = null): void
    {
        $configuredSlug = (string) config('aniver.event_slug', 'aniver-2026');
        $this->bumpAndForget("ev_epoch:{$configuredSlug}", "ev_meta_v2:{$configuredSlug}");

        if ($slug !== null && $slug !== '' && $slug !== $configuredSlug) {
            $this->bumpAndForget("ev_epoch:{$slug}", "ev_meta_v2:{$slug}");
        }
        if ($eventId !== null && $eventId > 0) {
            $this->bumpAndForget("ev_ver_epoch:{$eventId}", "ev_ver_v2:{$eventId}");
        }
    }

    /**
     * Store the latest global (untargeted) wall remote command for short-lived HTTP fallback
     * on unpaired /tela screens if WebSocket is momentarily disconnected.
     *
     * @param array<string, mixed> $command
     */
    public function setActiveWallCommand(int $eventId, array $command, int $ttlSeconds = 60): void
    {
        $key = "wall_active_cmd:{$eventId}";
        $ttl = max(5, min(120, $ttlSeconds));
        try {
            if ($this->useRedisLua()) {
                $this->redisConn()->setex($key, $ttl, (string) json_encode($command, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            } else {
                Cache::put($key, $command, $ttl);
            }
        } catch (Throwable) {
            // Non-fatal: Reverb broadcast and DB wall_commands remain authoritative
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    public function getActiveWallCommand(int $eventId): ?array
    {
        $cmd = $this->readJson("wall_active_cmd:{$eventId}");
        if (!is_array($cmd) || empty($cmd['command_id']) || empty($cmd['action'])) {
            return null;
        }
        $expiresTs = (int) ($cmd['expires_ts'] ?? 0);
        if ($expiresTs > 0 && time() >= $expiresTs) {
            return null;
        }

        return $cmd;
    }

    public function clearActiveWallCommandForMedia(int $eventId, string $mediaPublicId): void
    {
        $key = "wall_active_cmd:{$eventId}";
        try {
            $cur = $this->readJson($key);
            if (!is_array($cur)) {
                return;
            }
            if (($cur['action'] ?? null) === 'show_now' && ($cur['payload']['media_id'] ?? null) === $mediaPublicId) {
                if ($this->useRedisLua()) {
                    $this->redisConn()->del($key);
                } else {
                    Cache::forget($key);
                }
            }
        } catch (Throwable) {
            // Non-fatal
        }
    }

    private function readEpoch(string $epochKey): int
    {
        if ($this->useRedisLua()) {
            try {
                return (int) ($this->redisConn()->get($epochKey) ?? 0);
            } catch (Throwable) {
                return 0;
            }
        }

        return (int) Cache::get($epochKey, 0);
    }

    private function readJson(string $key): ?array
    {
        if ($this->useRedisLua()) {
            try {
                $raw = $this->redisConn()->get($key);
                if (!is_string($raw) || $raw === '') {
                    return null;
                }
                $decoded = json_decode($raw, true);

                return is_array($decoded) ? $decoded : null;
            } catch (Throwable) {
                return null;
            }
        }

        $cached = Cache::get($key);

        return is_array($cached) ? $cached : null;
    }

    private function bumpAndForget(string $epochKey, string $dataKey): void
    {
        if ($this->useRedisLua()) {
            try {
                $this->redisConn()->eval(
                    self::LUA_INVALIDATE,
                    2,
                    $epochKey,
                    $dataKey
                );

                return;
            } catch (Throwable) {
                // Fall through safely
            }
        }

        $next = ((int) Cache::get($epochKey, 0)) + 1;
        Cache::forever($epochKey, $next);
        Cache::forget($dataKey);
    }

    private function useRedisLua(): bool
    {
        return config('cache.default') === 'redis';
    }

    private function redisConn()
    {
        $name = (string) config('cache.stores.redis.connection', 'cache');

        return Redis::connection($name);
    }
}
