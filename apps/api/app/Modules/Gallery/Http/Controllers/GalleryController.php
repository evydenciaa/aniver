<?php
declare(strict_types=1);

namespace App\Modules\Gallery\Http\Controllers;

use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Media\Support\MediaVisibilityScope;
use App\Modules\Operations\Services\EventCacheService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

class GalleryController
{
    public function __construct(
        private readonly ProjectionBuilder $projections,
        private readonly EventCacheService $eventCache,
    ) {}

    /**
     * Keyset-paginated public gallery feed (default 24 items, DESC by published_sequence, zero OFFSET).
     * Uses versioned pre-encoded JSON cache + conditional ETag/304 with zero DB queries on hit.
     */
    public function media(Request $request): Response
    {
        $event = $request->attributes->get('aniver.event_meta');
        if (!is_array($event)) {
            $event = $this->eventCache->currentMeta();
        }
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $type = (string) $request->query('type', 'all');
        if (!in_array($type, ['all', 'image', 'video'], true)) {
            return response()->json(['error' => 'invalid_type'], 422);
        }

        $limit = max(1, min(50, (int) $request->query('limit', 24)));
        $cursorSeq = $this->decodeCursor((string) $request->query('cursor', ''));
        $eventId = $event['id'];
        $wm = (int) ($event['wm'] ?? $this->eventCache->versions($eventId)['wm']);
        $cursorKey = $cursorSeq ?? 'top';
        $etag = "W/\"gm18-{$eventId}-{$wm}-{$type}-{$limit}-{$cursorKey}\"";

        if ($request->headers->get('If-None-Match') === $etag) {
            return response('', 304, [
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
            ]);
        }

        $cacheKey = "g_media18_json:{$eventId}:{$wm}:{$type}:{$limit}:{$cursorKey}";
        $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));

        $jsonBody = $this->eventCache->getRaw($cacheKey);
        if ($jsonBody === null) {
            $epochBefore = $this->eventCache->epochForSlug($slug);
            $snapshot = DB::transaction(function () use ($eventId, $type, $limit, $cursorSeq): array {
                $watermark = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_change_seq') ?? 0);

                $base = MediaVisibilityScope::applyPublicVisible(
                    DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id'),
                    $eventId
                )->where('media_editorial.featured', false);

                $counts = MediaVisibilityScope::publicCounts($eventId);

                if ($type !== 'all') {
                    $base->where('media.media_type', $type);
                }

                $total = $type === 'image' ? $counts['image'] : ($type === 'video' ? $counts['video'] : $counts['all']);

                if ($cursorSeq !== null) {
                    $base->where('media.published_sequence', '<', $cursorSeq);
                }

                $rows = $base
                    ->orderByDesc('media.published_sequence')
                    ->limit($limit + 1)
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

                $hasMore = $rows->count() > $limit;
                $slice = $hasMore ? $rows->slice(0, $limit)->values() : $rows;
                $nextCursor = $hasMore && $slice->isNotEmpty()
                    ? $this->encodeCursor((int) $slice->last()->published_sequence)
                    : null;

                return [
                    'watermark' => $watermark,
                    'total' => $total,
                    'counts' => $counts,
                    'has_more' => $hasMore,
                    'next_cursor' => $nextCursor,
                    'items' => $this->projections->buildMany($slice),
                ];
            });

            $jsonBody = (string) json_encode($snapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $actualWm = (int) $snapshot['watermark'];
            $etag = "W/\"gm18-{$eventId}-{$actualWm}-{$type}-{$limit}-{$cursorKey}\"";
            if ($actualWm === $wm) {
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
     * Legacy gallery endpoint: exclusive wall inserts must never appear in public gallery.
     */
    public function featured(Request $request): Response
    {
        $event = $request->attributes->get('aniver.event_meta');
        if (!is_array($event)) {
            $event = $this->eventCache->currentMeta();
        }
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        if (!in_array((string) $request->query('type', 'all'), ['all', 'image', 'video'], true)) {
            return response()->json(['error' => 'invalid_type'], 422);
        }
        $wm = (int) ($event['wm'] ?? $this->eventCache->versions($event['id'])['wm']);
        $etag = 'W/"gf18-'.$event['id'].'-'.$wm.'"';
        $headers = ['Cache-Control' => 'private, no-cache', 'ETag' => $etag];
        if ($request->headers->get('If-None-Match') === $etag) return response('', 304, $headers);
        return response()->json([
            'watermark' => $wm,
            'items' => [],
            'has_more' => false,
            'next_cursor' => null,
        ])->withHeaders($headers);
    }

    /**
     * Ordered delta change feed from watermark with explicit tombstones and resync detection.
     */
    public function changes(Request $request): Response
    {
        $event = $request->attributes->get('aniver.event_meta');
        if (!is_array($event)) {
            $event = $this->eventCache->currentMeta();
        }
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $wall = $request->query('audience') === 'wall';
        $audience = $wall ? 'wall' : 'gallery';
        $after = max(0, (int) $request->query('after', 0));
        $limit = max(1, min(200, (int) $request->query('limit', 100)));
        $eventId = $event['id'];
        $wm = (int) ($event['wm'] ?? $this->eventCache->versions($eventId)['wm']);
        $presRev = $wall ? (int) ($event['pres_rev'] ?? ($this->eventCache->versions($eventId)['pres_rev'] ?? 0)) : 0;
        $activeWallCmd = $wall ? $this->eventCache->getActiveWallCommand($eventId) : null;
        $cmdTag = is_array($activeWallCmd) ? '-'.substr((string) $activeWallCmd['command_id'], 0, 12) : '';
        $presTag = $wall ? "-p{$presRev}" : '';
        $etag = "W/\"gc18-{$audience}-{$eventId}-{$wm}-{$after}-{$limit}{$cmdTag}{$presTag}\"";

        if ($request->headers->get('If-None-Match') === $etag) {
            return response('', 304, [
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
            ]);
        }

        if ($after >= $wm && $wm > 0) {
            $countsKey = "g_counts18_json:{$audience}:{$eventId}:{$wm}";
            $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));
            $countsJson = $this->eventCache->getRaw($countsKey);
            if ($countsJson === null) {
                $epochBefore = $this->eventCache->epochForSlug($slug);
                $counts = MediaVisibilityScope::publicCounts($eventId, $wall);
                $countsJson = (string) json_encode($counts, JSON_UNESCAPED_UNICODE);
                $this->eventCache->putRawIfFresh($countsKey, $slug, $epochBefore, $countsJson, 60);
            } else {
                $counts = json_decode($countsJson, true) ?: MediaVisibilityScope::publicCounts($eventId, $wall);
            }

            $emptyBody = [
                'resync_required' => false,
                'watermark' => $wm,
                'latest_watermark' => $wm,
                'counts' => $counts,
                'has_more' => false,
                'changes' => [],
            ];
            if ($wall) {
                $emptyBody['active_command'] = $activeWallCmd;
                $emptyBody['presentation_rev'] = $presRev;
            }

            return response()->json($emptyBody)->withHeaders([
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
            ]);
        }

        $cacheKey = "g_chg18_json:{$audience}:{$eventId}:{$wm}:{$after}:{$limit}";
        $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));

        $jsonBody = $this->eventCache->getRaw($cacheKey);
        if ($jsonBody === null) {
            $epochBefore = $this->eventCache->epochForSlug($slug);
            $result = DB::transaction(function () use ($eventId, $after, $limit, $wall): array {
                $watermark = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_change_seq') ?? 0);
                $minAvailable = DB::table('media_change_log')->where('event_id', $eventId)->min('change_sequence');

                if ($after > 0 && $minAvailable !== null && $after < ((int) $minAvailable - 1)) {
                    return [
                        'resync_required' => true,
                        'watermark' => $watermark,
                        'latest_watermark' => $watermark,
                        'changes' => [],
                        'has_more' => false,
                    ];
                }

                $rows = DB::table('media_change_log')
                    ->where('event_id', $eventId)
                    ->where('change_sequence', '>', $after)
                    ->orderBy('change_sequence')
                    ->limit($limit + 1)
                    ->get();

                $hasMore = $rows->count() > $limit;
                $slice = $hasMore ? $rows->slice(0, $limit)->values() : $rows;

                // Keep every change sequence, but represent wall-only media as a gallery tombstone.
                // Also redact earlier upserts if the item is currently exclusive or deleted.
                $excluded = DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
                    ->whereIn('media.id', $slice->pluck('media_id'))
                    ->where(function ($q) use ($wall): void {
                        $q->whereNotNull('media.deleted_at');
                        if (!$wall) $q->orWhere('media_editorial.featured', true);
                    })->pluck('media.public_id')->all();
                $changes = $slice->map(static function ($r) use ($wall, $excluded): array {
                    $projection = $r->operation === 'upsert' && $r->projection_json
                        ? json_decode((string) $r->projection_json, true) : null;
                    $remove = $r->operation === 'remove' || in_array($r->public_id, $excluded, true)
                        || (!$wall && !empty($projection['featured']));
                    return [
                        'change_sequence' => (int) $r->change_sequence,
                        'operation' => $remove ? 'remove' : 'upsert',
                        'public_id' => (string) $r->public_id,
                        'public_version' => (int) $r->public_version,
                        'media' => $remove ? null : $projection,
                    ];
                })->all();

                $nextWatermark = $slice->isNotEmpty() ? (int) $slice->last()->change_sequence : $watermark;
                $counts = MediaVisibilityScope::publicCounts($eventId, $wall);

                return [
                    'resync_required' => false,
                    'watermark' => $nextWatermark,
                    'latest_watermark' => $watermark,
                    'counts' => $counts,
                    'has_more' => $hasMore,
                    'changes' => $changes,
                ];
            });

            $jsonBody = (string) json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $actualWm = (int) ($result['latest_watermark'] ?? $result['watermark']);
            $etag = "W/\"gc18-{$audience}-{$eventId}-{$actualWm}-{$after}-{$limit}{$cmdTag}{$presTag}\"";
            if ($actualWm === $wm) {
                $this->eventCache->putRawIfFresh($cacheKey, $slug, $epochBefore, $jsonBody, 60);
            }
        }

        if ($wall) {
            $decoded = json_decode($jsonBody, true);
            if (is_array($decoded)) {
                $decoded['presentation_rev'] = $presRev;
                if ($activeWallCmd !== null) {
                    $decoded['active_command'] = $activeWallCmd;
                }
                $jsonBody = (string) json_encode($decoded, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            }
        }

        return response($jsonBody, 200, [
            'Content-Type' => 'application/json',
            'ETag' => $etag,
            'Cache-Control' => 'private, no-cache',
        ]);
    }

    private function encodeCursor(int $seq): string
    {
        return rtrim(strtr(base64_encode(json_encode(['s' => $seq])), '+/', '-_'), '=');
    }

    private function decodeCursor(string $cursor): ?int
    {
        if ($cursor === '') {
            return null;
        }
        $raw = base64_decode(strtr($cursor, '-_', '+/'), true);
        if ($raw === false) {
            return null;
        }
        $parsed = json_decode($raw, true);

        return is_array($parsed) && isset($parsed['s']) && is_int($parsed['s']) && $parsed['s'] > 0
            ? $parsed['s']
            : null;
    }
}

