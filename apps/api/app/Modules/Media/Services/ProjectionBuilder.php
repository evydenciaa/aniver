<?php
declare(strict_types=1);

namespace App\Modules\Media\Services;

use App\Modules\Operations\Support\TimestampFormatter;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Builds strictly sanitized public media projections.
 * Never exposes private storage keys, original filenames, sender JIDs, or raw originals.
 */
class ProjectionBuilder
{
    public function variantUrl(string $publicId, string $variantKey, int $generation, ?int $version = null): string
    {
        $base = "/media/{$publicId}/{$variantKey}/{$generation}";

        return ($version !== null && $version > 0) ? "{$base}?v={$version}" : $base;
    }

    public function buildForMediaId(int $mediaId): ?array
    {
        $row = DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->where('media.id', $mediaId)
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
            ->first();

        if ($row === null) {
            return null;
        }

        $variants = DB::table('media_variants')
            ->where('media_id', $mediaId)
            ->where('generation', (int) $row->active_generation)
            ->where('confirmed', true)
            ->get();

        return $this->assemble($row, $variants);
    }

    /**
     * Batch build public projections for many rows with a single variants query.
     *
     * @param iterable<object> $rows
     * @return array<int, array<string, mixed>>
     */
    public function buildMany(iterable $rows): array
    {
        $list = [];
        $ids = [];
        foreach ($rows as $row) {
            $list[] = $row;
            $ids[] = (int) $row->id;
        }
        if ($ids === []) {
            return [];
        }

        $grouped = DB::table('media_variants')
            ->whereIn('media_id', $ids)
            ->where('confirmed', true)
            ->get()
            ->groupBy('media_id');

        $out = [];
        foreach ($list as $row) {
            $gen = (int) $row->active_generation;
            /** @var Collection<int, object> $v */
            $v = ($grouped->get($row->id) ?? collect())->filter(static fn ($x) => (int) $x->generation === $gen);
            $out[] = $this->assemble($row, $v);
        }

        return $out;
    }

    public function assemble(object $row, Collection $variants): array
    {
        $publicId = (string) $row->public_id;
        $gen = (int) $row->active_generation;
        $byKey = [];
        foreach ($variants as $v) {
            $byKey[(string) $v->variant_key] = $v;
        }

        $isVideo = (string) $row->media_type === 'video';
        $imageVariants = [];
        $posterVariants = [];
        $primaryChecksum = '';

        if ($isVideo) {
            $map = [
                'poster_320' => 'thumb320',
                'poster_640' => 'thumb640',
                'poster_960' => 'feed960',
                'poster_1600' => 'gallery',
            ];
            foreach ($map as $vk => $alias) {
                if (isset($byKey[$vk])) {
                    $v = $byKey[$vk];
                    $posterVariants[$alias] = [
                        'src' => $this->variantUrl($publicId, $vk, $gen),
                        'width' => (int) $v->width,
                        'height' => (int) $v->height,
                    ];
                }
            }
            $videoVar = $byKey['video_mp4'] ?? null;
            $src = $videoVar ? $this->variantUrl($publicId, 'video_mp4', $gen) : null;
            $wallSrc = $src;
            $poster = $posterVariants['feed960']['src']
                ?? $posterVariants['thumb640']['src']
                ?? $posterVariants['gallery']['src']
                ?? null;
            $bytes = $videoVar ? (int) $videoVar->bytes : 0;
            $mime = $videoVar ? (string) $videoVar->mime : 'video/mp4';
            $primaryChecksum = is_string($videoVar->checksum_sha256 ?? null) ? (string) $videoVar->checksum_sha256 : '';
        } else {
            $map = [
                'thumb_320' => 'thumb320',
                'thumb_640' => 'thumb640',
                'feed_960' => 'feed960',
                'gallery_1600' => 'gallery',
            ];
            foreach ($map as $vk => $alias) {
                if (isset($byKey[$vk])) {
                    $v = $byKey[$vk];
                    $imageVariants[$alias] = [
                        'src' => $this->variantUrl($publicId, $vk, $gen),
                        'width' => (int) $v->width,
                        'height' => (int) $v->height,
                    ];
                }
            }
            $galleryVar = $byKey['gallery_1600'] ?? $byKey['feed_960'] ?? $byKey['thumb_640'] ?? null;
            $wallVar = $byKey['wall_1920'] ?? $galleryVar;
            $src = $galleryVar ? $this->variantUrl($publicId, (string) $galleryVar->variant_key, $gen) : null;
            $wallSrc = $wallVar ? $this->variantUrl($publicId, (string) $wallVar->variant_key, $gen) : $src;
            $poster = null;
            $bytes = $galleryVar ? (int) $galleryVar->bytes : 0;
            $mime = 'image/jpeg';
            $primaryChecksum = is_string($wallVar->checksum_sha256 ?? ($galleryVar->checksum_sha256 ?? null))
                ? (string) ($wallVar->checksum_sha256 ?? $galleryVar->checksum_sha256)
                : '';
        }

        // File cache version is derived strictly from active_generation + variant binary checksum,
        // NEVER from editorial public_version — so feature/unfeature/restore never bust media caches
        // or interrupt active wall slides. Hidden revocation is enforced via MediaDeliveryController (404 + ETag).
        $assetHash = $primaryChecksum !== '' ? '-'.substr($primaryChecksum, 0, 8) : '';
        $assetVersion = "g{$gen}{$assetHash}";

        $hidden = (bool) $row->hidden;
        $featured = (bool) $row->featured && !$hidden;

        return [
            'id' => $publicId,
            'seq' => $row->published_sequence !== null ? (int) $row->published_sequence : 0,
            'version' => (int) $row->public_version,
            'assetVersion' => $assetVersion,
            'type' => $isVideo ? 'video' : 'image',
            'mime' => $mime,
            'width' => (int) ($row->width ?? ($isVideo ? 1280 : 1600)),
            'height' => (int) ($row->height ?? ($isVideo ? 720 : 1067)),
            'durationMs' => $row->duration_ms !== null ? (int) $row->duration_ms : null,
            'bytes' => $bytes,
            'src' => $src,
            'wallSrc' => $wallSrc,
            'variants' => $imageVariants,
            'poster' => $poster,
            'posterVariants' => $posterVariants,
            'featured' => $featured,
            'wallOnly' => $featured,
            'featureSeq' => $featured && $row->feature_sequence !== null ? (int) $row->feature_sequence : null,
            'hidden' => $hidden,
            'cacheAuthorized' => !$hidden && $src !== null,
            'label' => $isVideo ? 'Vídeo da festa' : 'Momento da festa',
            'publishedAt' => TimestampFormatter::toIso8601($row->first_published_at),
        ];
    }
}

