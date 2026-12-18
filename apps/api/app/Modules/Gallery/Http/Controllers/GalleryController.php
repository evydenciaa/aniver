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
        $etag = "W/\"gm-{$eventId}-{$wm}-{$type}-{$limit}-{$cursorKey}\"";

        if ($request->headers->get('If-None-Match') === $etag) {
            return response('', 304, [
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
            ]);
        }

        $cacheKey = "g_media_json:{$eventId}:{$wm}:{$type}:{$limit}:{$cursorKey}";
        $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));

        $jsonBody = $this->eventCache->getRaw($cacheKey);
        if ($jsonBody === null) {
            $epochBefore = $this->eventCache->epochForSlug($slug);
            $snapshot = DB::transaction(function () use ($eventId, $type, $limit, $cursorSeq): array {
                $watermark = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_change_seq') ?? 0);

                $base = MediaVisibilityScope::applyPublicVisible(
                    DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id'),
                    $eventId
                );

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
            $etag = "W/\"gm-{$eventId}-{$actualWm}-{$type}-{$limit}-{$cursorKey}\"";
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
     * Separate keyset-paginated featured section ordered by feature_sequence DESC.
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

        $type = (string) $request->query('type', 'all');
        if (!in_array($type, ['all', 'image', 'video'], true)) {
            return response()->json(['error' => 'invalid_type'], 422);
        }

        $limit = max(1, min(24, (int) $request->query('limit', 8)));
        $cursorSeq = $this->decodeCursor((string) $request->query('cursor', ''));
        $eventId = $event['id'];
        $wm = (int) ($event['wm'] ?? $this->eventCache->versions($eventId)['wm']);
        $cursorKey = $cursorSeq ?? 'top';
        $etag = "W/\"gf-{$eventId}-{$wm}-{$type}-{$limit}-{$cursorKey}\"";

        if ($request->headers->get('If-None-Match') === $etag) {
            return response('', 304, [
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
            ]);
        }

        $cacheKey = "g_feat_json:{$eventId}:{$wm}:{$type}:{$limit}:{$cursorKey}";
        $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));

        $jsonBody = $this->eventCache->getRaw($cacheKey);
        if ($jsonBody === null) {
            $epochBefore = $this->eventCache->epochForSlug($slug);
            $featData = DB::transaction(function () use ($eventId, $type, $limit, $cursorSeq): array {
                $dbWm = (int) (DB::table('event_counters')->where('event_id', $eventId)->value('last_change_seq') ?? 0);
                $base = DB::table('media_editorial')
                    ->join('media', 'media.id', '=', 'media_editorial.media_id')
                    ->where('media.event_id', $eventId)
                    ->whereNotNull('media.published_sequence')
                    ->whereNotNull('media.first_published_at')
                    ->where('media.processing_status', 'ready')
                    ->where('media.safety_status', 'approved')
                    ->where('media_editorial.featured', true)
                    ->where('media_editorial.hidden', false);

                if ($type !== 'all') {
                    $base->where('media.media_type', $type);
                }
                if ($cursorSeq !== null) {
                    $base->where('media_editorial.feature_sequence', '<', $cursorSeq);
                }

                $rows = $base
                    ->orderByDesc('media_editorial.feature_sequence')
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

                return [
                    'db_wm' => $dbWm,
                    'payload' => [
                        'watermark' => $dbWm,
                        'items' => $this->projections->buildMany($slice),
                        'has_more' => $hasMore,
                        'next_cursor' => $hasMore && $slice->isNotEmpty()
                            ? $this->encodeCursor((int) $slice->last()->feature_sequence)
                            : null,
                    ],
                ];
            });

            $jsonBody = (string) json_encode($featData['payload'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $actualWm = (int) $featData['db_wm'];
            $etag = "W/\"gf-{$eventId}-{$actualWm}-{$type}-{$limit}-{$cursorKey}\"";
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

        $after = max(0, (int) $request->query('after', 0));
        $limit = max(1, min(200, (int) $request->query('limit', 100)));
        $eventId = $event['id'];
        $wm = (int) ($event['wm'] ?? $this->eventCache->versions($eventId)['wm']);
        $etag = "W/\"gc-{$eventId}-{$wm}-{$after}-{$limit}\"";

        if ($request->headers->get('If-None-Match') === $etag) {
            return response('', 304, [
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
            ]);
        }

        if ($after >= $wm && $wm > 0) {
            $countsKey = "g_counts_json:{$eventId}:{$wm}";
            $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));
            $countsJson = $this->eventCache->getRaw($countsKey);
            if ($countsJson === null) {
                $epochBefore = $this->eventCache->epochForSlug($slug);
                $counts = MediaVisibilityScope::publicCounts($eventId);
                $countsJson = (string) json_encode($counts, JSON_UNESCAPED_UNICODE);
                $this->eventCache->putRawIfFresh($countsKey, $slug, $epochBefore, $countsJson, 60);
            } else {
                $counts = json_decode($countsJson, true) ?: MediaVisibilityScope::publicCounts($eventId);
            }

            return response()->json([
                'resync_required' => false,
                'watermark' => $wm,
                'latest_watermark' => $wm,
                'counts' => $counts,
                'has_more' => false,
                'changes' => [],
            ])->withHeaders([
                'ETag' => $etag,
                'Cache-Control' => 'private, no-cache',
            ]);
        }

        $cacheKey = "g_chg_json:{$eventId}:{$wm}:{$after}:{$limit}";
        $slug = (string) ($event['slug'] ?? config('aniver.event_slug', 'aniver-2026'));

        $jsonBody = $this->eventCache->getRaw($cacheKey);
        if ($jsonBody === null) {
            $epochBefore = $this->eventCache->epochForSlug($slug);
            $result = DB::transaction(function () use ($eventId, $after, $limit): array {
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

                $changes = $slice->map(static fn ($r) => [
                    'change_sequence' => (int) $r->change_sequence,
                    'operation' => (string) $r->operation,
                    'public_id' => (string) $r->public_id,
                    'public_version' => (int) $r->public_version,
                    'media' => $r->operation === 'upsert' && $r->projection_json
                        ? json_decode((string) $r->projection_json, true)
                        : null,
                ])->all();

                $nextWatermark = $slice->isNotEmpty() ? (int) $slice->last()->change_sequence : $watermark;
                $counts = MediaVisibilityScope::publicCounts($eventId);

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
            $etag = "W/\"gc-{$eventId}-{$actualWm}-{$after}-{$limit}\"";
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
