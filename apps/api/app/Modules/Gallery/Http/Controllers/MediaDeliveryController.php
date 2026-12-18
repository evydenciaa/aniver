<?php
declare(strict_types=1);

namespace App\Modules\Gallery\Http\Controllers;

use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Services\EventCacheService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Authorized variant-only delivery with full HTTP Range (206) support.
 * Private originals are NEVER served by this controller.
 */
class MediaDeliveryController
{
    private const ALLOWED_VARIANTS = [
        'thumb_320',
        'thumb_640',
        'feed_960',
        'gallery_1600',
        'wall_1920',
        'video_mp4',
        'poster_320',
        'poster_640',
        'poster_960',
        'poster_1600',
    ];

    public function __construct(
        private readonly StorageService $storage,
        private readonly EventCacheService $eventCache,
    ) {}

    public function show(Request $request, string $publicId, string $variantKey, int $generation): Response
    {
        if (!in_array($variantKey, self::ALLOWED_VARIANTS, true) || $generation < 1) {
            return response()->json(['error' => 'not_found'], 404);
        }

        $event = $this->eventCache->currentMeta();
        if ($event === null) {
            return response()->json(['error' => 'not_found'], 404);
        }

        $isAdmin = $request->user()?->active === true;
        if ($event['access_mode'] !== 'public_link' && !$isAdmin) {
            return response()->json(['error' => 'forbidden'], 403);
        }

        $row = DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->join('media_variants', 'media_variants.media_id', '=', 'media.id')
            ->where('media.event_id', $event['id'])
            ->where('media.public_id', $publicId)
            ->whereNull('media.deleted_at')
            ->where('media_variants.variant_key', $variantKey)
            ->where('media_variants.generation', $generation)
            ->where('media_variants.confirmed', true)
            ->select([
                'media.processing_status',
                'media.safety_status',
                'media.active_generation',
                'media_editorial.hidden',
                'media_variants.storage_key',
                'media_variants.mime',
                'media_variants.bytes',
                'media_variants.checksum_sha256',
            ])
            ->first();

        if ($row === null) {
            return response()->json(['error' => 'not_found'], 404);
        }

        // Hidden or unpublished assets are strictly revoked from public viewers
        if (!$isAdmin && ($row->hidden || $row->processing_status !== 'ready' || $row->safety_status !== 'approved' || (int) $row->active_generation !== $generation)) {
            return response()->json(['error' => 'revoked'], 404);
        }

        $absPath = $this->storage->absolutePath((string) $row->storage_key);
        if (!is_file($absPath)) {
            return response()->json(['error' => 'not_found'], 404);
        }

        // Revocable media MUST revalidate with strong ETag rather than caching immutable for 1 year.
        // Uses private, no-cache, must-revalidate (compatible with WallAssetCache while revoking hidden media immediately).
        $cacheControl = ($event['access_mode'] === 'public_link' && !$row->hidden)
            ? 'private, no-cache, must-revalidate'
            : 'private, no-store';

        $etag = '"'.substr((string) $row->checksum_sha256, 0, 24).'"';
        if ($request->headers->get('If-None-Match') === $etag && !$request->headers->has('Range')) {
            return response('', 304, [
                'ETag' => $etag,
                'Cache-Control' => $cacheControl,
            ]);
        }

        // Fast-path: hand off file/Range serving to Nginx gateway when configured
        if (config('aniver.media.use_x_accel')) {
            $prefix = rtrim((string) config('aniver.media.x_accel_prefix', '/_internal_variants'), '/');
            $rel = ltrim((string) $row->storage_key, '/');
            // storage_key starts with "variants/...", strip leading "variants/" for internal alias
            $sub = str_starts_with($rel, 'variants/') ? substr($rel, strlen('variants/')) : $rel;

            return response('', 200, [
                'Content-Type' => (string) $row->mime,
                'Cache-Control' => $cacheControl,
                'ETag' => $etag,
                'Accept-Ranges' => 'bytes',
                'X-Content-Type-Options' => 'nosniff',
                'X-Accel-Redirect' => $prefix.'/'.$sub,
            ]);
        }

        return $this->streamWithRange($request, $absPath, (string) $row->mime, $cacheControl, $etag);
    }

    private function streamWithRange(Request $request, string $path, string $mime, string $cacheControl, string $etag): Response
    {
        $size = (int) filesize($path);
        $start = 0;
        $end = max(0, $size - 1);
        $status = 200;

        $range = $request->headers->get('Range');
        if (is_string($range) && preg_match('/^bytes=(\d*)-(\d*)$/', trim($range), $m)) {
            if ($m[1] === '' && $m[2] !== '') {
                $suffix = (int) $m[2];
                $start = max(0, $size - $suffix);
            } else {
                $start = (int) $m[1];
                if ($m[2] !== '') {
                    $end = min($end, (int) $m[2]);
                }
            }
            if ($start > $end || $start >= $size) {
                return response('', 416, ['Content-Range' => "bytes */{$size}"]);
            }
            $status = 206;
        }

        $length = ($end - $start) + 1;
        $headers = [
            'Content-Type' => $mime,
            'Content-Length' => (string) $length,
            'Accept-Ranges' => 'bytes',
            'Cache-Control' => $cacheControl,
            'ETag' => $etag,
            'X-Content-Type-Options' => 'nosniff',
        ];
        if ($status === 206) {
            $headers['Content-Range'] = "bytes {$start}-{$end}/{$size}";
        }

        return new StreamedResponse(static function () use ($path, $start, $length): void {
            $fh = fopen($path, 'rb');
            if ($fh === false) {
                return;
            }
            try {
                if ($start > 0) {
                    fseek($fh, $start);
                }
                $remaining = $length;
                while ($remaining > 0 && !feof($fh)) {
                    $chunk = fread($fh, min(65536, $remaining));
                    if ($chunk === false || $chunk === '') {
                        break;
                    }
                    echo $chunk;
                    $remaining -= strlen($chunk);
                }
            } finally {
                fclose($fh);
            }
        }, $status, $headers);
    }
}

