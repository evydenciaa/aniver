<?php
declare(strict_types=1);

namespace App\Modules\Media\Support;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Single source of truth for public media visibility predicates and counts.
 * Shared across GalleryController, WallController, EditorialController, and DiagnosticsController
 * so public and administrative counters can never diverge.
 */
final class MediaVisibilityScope
{
    public static function applyPublicVisible(Builder $query, int $eventId): Builder
    {
        return $query
            ->where('media.event_id', $eventId)
            ->whereNotNull('media.published_sequence')
            ->whereNotNull('media.first_published_at')
            ->where('media.processing_status', 'ready')
            ->where('media.safety_status', 'approved')
            ->where('media_editorial.hidden', false)
            ->whereNull('media.deleted_at');
    }

    /**
     * Single-query aggregate of all public counters for an event.
     *
     * @return array{all:int,image:int,video:int,featured:int}
     */
    public static function publicCounts(int $eventId, bool $wall = false): array
    {
        $row = self::applyPublicVisible(
            DB::table('media')->join('media_editorial', 'media_editorial.media_id', '=', 'media.id'),
            $eventId
        )
            ->when(!$wall, fn ($query) => $query->where('media_editorial.featured', false))
            ->selectRaw("
                COUNT(*)::int AS total_all,
                COUNT(*) FILTER (WHERE media.media_type = 'image')::int AS total_image,
                COUNT(*) FILTER (WHERE media.media_type = 'video')::int AS total_video,
                COUNT(*) FILTER (WHERE media_editorial.featured = true)::int AS total_featured
            ")
            ->first();

        return [
            'all' => (int) ($row->total_all ?? 0),
            'image' => (int) ($row->total_image ?? 0),
            'video' => (int) ($row->total_video ?? 0),
            'featured' => (int) ($row->total_featured ?? 0),
        ];
    }
}

