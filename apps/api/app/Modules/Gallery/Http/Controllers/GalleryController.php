<?php
declare(strict_types=1);

namespace App\Modules\Gallery\Http\Controllers;

use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Operations\Models\Event;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

class GalleryController
{
    public function __construct(
        private readonly ProjectionBuilder $projections,
    ) {}

    /**
     * Keyset-paginated public gallery feed (default 24 items, DESC by published_sequence, zero OFFSET).
     */
    public function media(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $type = (string) $request->query('type', 'all');
        if (!in_array($type, ['all', 'image', 'video'], true)) {
            return response()->json(['error' => 'invalid_type'], 422);
        }

        $limit = max(1, min(50, (int) $request->query('limit', 24)));
        $cursorSeq = $this->decodeCursor((string) $request->query('cursor', ''));
        $wm = (int) (DB::table('event_counters')->where('event_id', $event->id)->value('last_change_seq') ?? 0);
        $cacheKey = "g_media:{$event->id}:{$wm}:{$type}:{$limit}:".($cursorSeq ?? 'top');

        $snapshot = Cache::remember($cacheKey, 15, fn (): array => DB::transaction(function () use ($event, $type, $limit, $cursorSeq): array {
            $watermark = (int) (DB::table('event_counters')->where('event_id', $event->id)->value('last_change_seq') ?? 0);

            $base = DB::table('media')
                ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
                ->where('media.event_id', $event->id)
                ->whereNotNull('media.published_sequence')
                ->whereNotNull('media.first_published_at')
                ->where('media.processing_status', 'ready')
                ->where('media.safety_status', 'approved')
                ->where('media_editorial.hidden', false);

            if ($type !== 'all') {
                $base->where('media.media_type', $type);
            }

            $total = (int) (clone $base)->count();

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
                'has_more' => $hasMore,
                'next_cursor' => $nextCursor,
                'items' => $this->projections->buildMany($slice),
            ];
        }));

        return response()->json($snapshot);
    }

    /**
     * Separate keyset-paginated featured section ordered by feature_sequence DESC.
     */
    public function featured(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $type = (string) $request->query('type', 'all');
        if (!in_array($type, ['all', 'image', 'video'], true)) {
            return response()->json(['error' => 'invalid_type'], 422);
        }

        $limit = max(1, min(24, (int) $request->query('limit', 8)));
        $cursorSeq = $this->decodeCursor((string) $request->query('cursor', ''));

        $base = DB::table('media_editorial')
            ->join('media', 'media.id', '=', 'media_editorial.media_id')
            ->where('media.event_id', $event->id)
            ->whereNotNull('media.published_sequence')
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

        return response()->json([
            'items' => $this->projections->buildMany($slice),
            'has_more' => $hasMore,
            'next_cursor' => $hasMore && $slice->isNotEmpty()
                ? $this->encodeCursor((int) $slice->last()->feature_sequence)
                : null,
        ]);
    }

    /**
     * Ordered delta change feed from watermark with explicit tombstones and resync detection.
     */
    public function changes(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $after = max(0, (int) $request->query('after', 0));
        $limit = max(1, min(200, (int) $request->query('limit', 100)));
        $wm = (int) (DB::table('event_counters')->where('event_id', $event->id)->value('last_change_seq') ?? 0);
        if ($after >= $wm && $wm > 0) {
            return response()->json([
                'resync_required' => false,
                'watermark' => $wm,
                'latest_watermark' => $wm,
                'has_more' => false,
                'changes' => [],
            ]);
        }

        $result = Cache::remember("g_chg:{$event->id}:{$wm}:{$after}:{$limit}", 15, fn (): array => DB::transaction(function () use ($event, $after, $limit): array {
            $watermark = (int) (DB::table('event_counters')->where('event_id', $event->id)->value('last_change_seq') ?? 0);
            $minAvailable = DB::table('media_change_log')->where('event_id', $event->id)->min('change_sequence');

            if ($after > 0 && $minAvailable !== null && $after < ((int) $minAvailable - 1)) {
                return [
                    'resync_required' => true,
                    'watermark' => $watermark,
                    'changes' => [],
                    'has_more' => false,
                ];
            }

            $rows = DB::table('media_change_log')
                ->where('event_id', $event->id)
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

            return [
                'resync_required' => false,
                'watermark' => $nextWatermark,
                'latest_watermark' => $watermark,
                'has_more' => $hasMore,
                'changes' => $changes,
            ];
        }));

        return response()->json($result);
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
