<?php
declare(strict_types=1);

namespace App\Modules\Processing\Services;

use App\Modules\Media\Services\StorageService;
use DateTimeImmutable;
use DateTimeZone;
use RuntimeException;
use Symfony\Component\Process\Process;

/**
 * Production video processor backed by FFprobe & FFmpeg (no shell interpolation,
 * bounded threads/memory/duration, MP4 faststart, Range-ready, and libvips posters).
 */
class VideoProcessor
{
    public function __construct(
        private readonly StorageService $storage,
        private readonly ImageProcessor $images,
    ) {}

    /**
     * @return array{width:int,height:int,duration_ms:int,video_codec:string,pix_fmt:string,audio_codec:?string,remuxable:bool}
     */
    public function probe(string $absolutePath): array
    {
        $bin = (string) config('aniver.media.ffprobe_bin', 'ffprobe');
        $proc = new Process([
            $bin,
            '-v', 'error',
            '-print_format', 'json',
            '-show_format',
            '-show_streams',
            $absolutePath,
        ], null, null, null, 30.0);
        $proc->run();

        if (!$proc->isSuccessful()) {
            throw new RuntimeException('ffprobe_failed:'.mb_substr(trim($proc->getErrorOutput()), 0, 200));
        }

        $json = json_decode($proc->getOutput(), true);
        if (!is_array($json) || !is_array($json['streams'] ?? null)) {
            throw new RuntimeException('invalid_video_probe');
        }

        $video = null;
        $audio = null;
        foreach ($json['streams'] as $stream) {
            if (!is_array($stream)) {
                continue;
            }
            if (($stream['codec_type'] ?? '') === 'video' && $video === null) {
                $video = $stream;
            } elseif (($stream['codec_type'] ?? '') === 'audio' && $audio === null) {
                $audio = $stream;
            }
        }

        if ($video === null) {
            throw new RuntimeException('missing_video_stream');
        }

        $width = (int) ($video['width'] ?? 0);
        $height = (int) ($video['height'] ?? 0);
        if ($width <= 0 || $height <= 0) {
            throw new RuntimeException('invalid_video_geometry');
        }

        // Handle rotation side_data / tag
        $rotation = 0;
        if (isset($video['tags']['rotate'])) {
            $rotation = abs((int) $video['tags']['rotate']) % 360;
        }
        foreach ($video['side_data_list'] ?? [] as $sd) {
            if (is_array($sd) && isset($sd['rotation'])) {
                $rotation = abs((int) $sd['rotation']) % 360;
            }
        }
        if (in_array($rotation, [90, 270], true)) {
            [$width, $height] = [$height, $width];
        }

        $durationSec = (float) ($json['format']['duration'] ?? $video['duration'] ?? 0);
        $durationMs = max(0, (int) round($durationSec * 1000));
        $maxDurationMs = (int) config('aniver.limits.max_video_duration_ms', 600_000);
        if ($durationMs <= 0 || $durationMs > $maxDurationMs) {
            throw new RuntimeException('invalid_video_duration');
        }

        $vCodec = strtolower((string) ($video['codec_name'] ?? ''));
        $pixFmt = strtolower((string) ($video['pix_fmt'] ?? ''));
        $aCodec = $audio !== null ? strtolower((string) ($audio['codec_name'] ?? '')) : null;
        $remuxable = $vCodec === 'h264'
            && $pixFmt === 'yuv420p'
            && $rotation === 0
            && max($width, $height) <= 1920
            && ($aCodec === null || $aCodec === 'aac');

        $capturedAt = null;
        $rawCreated = $json['format']['tags']['creation_time'] ?? $video['tags']['creation_time'] ?? null;
        if (is_string($rawCreated) && trim($rawCreated) !== '') {
            try {
                $dt = new DateTimeImmutable(trim($rawCreated));
                $yr = (int) $dt->format('Y');
                if ($yr >= 2000 && $yr <= 2100) {
                    $capturedAt = $dt->setTimezone(new DateTimeZone('UTC'))->format(DATE_ATOM);
                }
            } catch (\Throwable) {
                $capturedAt = null;
            }
        }

        return [
            'width' => $width,
            'height' => $height,
            'rotation' => $rotation,
            'duration_ms' => $durationMs,
            'captured_at' => $capturedAt,
            'video_codec' => $vCodec,
            'pix_fmt' => $pixFmt,
            'audio_codec' => $aCodec,
            'remuxable' => $remuxable,
        ];
    }

    /**
     * Orientation-aware FFmpeg scale filter:
     * - Portrait (height > width): fit within 720x1280 (preserves 9:16 vertical clarity instead of crushing to 406x720).
     * - Landscape / square (width >= height): fit within 1280x720.
     * Never upscales, preserves aspect ratio, and guarantees even dimensions (yuv420p compatible).
     */
    public static function buildScaleFilter(int $orientedWidth, int $orientedHeight): string
    {
        if ($orientedHeight > $orientedWidth) {
            return "scale='min(720,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
        }

        return "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
    }

    /**
     * @return array{width:int,height:int,duration_ms:int,variants:array<int, array<string, mixed>>}
     */
    public function process(string $sourceAbsPath, int $eventId, string $publicId, int $generation, int $fencingToken = 0): array
    {
        $info = $this->probe($sourceAbsPath);
        $ffmpeg = (string) config('aniver.media.ffmpeg_bin', 'ffmpeg');
        $threads = (string) config('aniver.media.ffmpeg_threads', 1);
        $timeout = (int) config('aniver.media.process_timeout_video', 300);

        $tmpDir = $this->storage->absolutePath('tmp/vid_'.$publicId.'_g'.$generation.'_'.bin2hex(random_bytes(4)));
        @mkdir($tmpDir, 0770, true);
        $tmpMp4 = $tmpDir.DIRECTORY_SEPARATOR.'video.mp4';
        $tmpPoster = $tmpDir.DIRECTORY_SEPARATOR.'poster_raw.jpg';

        try {
            if ($info['remuxable']) {
                $cmd = [
                    $ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
                    '-i', $sourceAbsPath,
                    '-map', '0:v:0', '-map', '0:a:0?',
                    '-c', 'copy',
                    '-map_metadata', '-1',
                    '-movflags', '+faststart',
                    $tmpMp4,
                ];
            } else {
                $scaleFilter = self::buildScaleFilter($info['width'], $info['height']);
                $cmd = [
                    $ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
                    '-threads', $threads,
                    '-i', $sourceAbsPath,
                    '-map', '0:v:0', '-map', '0:a:0?',
                    '-vf', $scaleFilter,
                    '-c:v', 'libx264', '-profile:v', 'main', '-level:v', '4.0', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
                    '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
                    '-map_metadata', '-1',
                    '-movflags', '+faststart',
                    '-threads', $threads,
                    $tmpMp4,
                ];
            }

            $proc = new Process($cmd, null, null, null, (float) $timeout);
            $proc->run();
            if (!$proc->isSuccessful() || !is_file($tmpMp4) || filesize($tmpMp4) <= 0) {
                throw new RuntimeException('ffmpeg_transcode_failed:'.mb_substr(trim($proc->getErrorOutput()), 0, 220));
            }

            $outInfo = $this->probe($tmpMp4);

            // Extract poster frame (at 0.5s if duration >= 1s, else 0s)
            $seek = $outInfo['duration_ms'] >= 1000 ? '00:00:00.5' : '00:00:00';
            $posterProc = new Process([
                $ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
                '-ss', $seek,
                '-i', $tmpMp4,
                '-frames:v', '1',
                '-q:v', '2',
                $tmpPoster,
            ], null, null, null, 30.0);
            $posterProc->run();
            if (!$posterProc->isSuccessful() || !is_file($tmpPoster) || filesize($tmpPoster) <= 0) {
                throw new RuntimeException('ffmpeg_poster_failed');
            }

            $posterRes = $this->images->generateVariants(
                $tmpPoster,
                $eventId,
                $publicId,
                $generation,
                ImageProcessor::POSTER_PROFILES,
                $fencingToken,
            );

            $destKey = $this->storage->variantKey($eventId, $publicId, $generation, 'video_mp4', 'mp4', $fencingToken);
            $stored = $this->storage->atomicMoveIntoStorage($tmpMp4, $destKey);

            $variants = $posterRes['variants'];
            $variants[] = [
                'variant_key' => 'video_mp4',
                'generation' => $generation,
                'storage_key' => $stored['storage_key'],
                'mime' => 'video/mp4',
                'width' => $outInfo['width'],
                'height' => $outInfo['height'],
                'bytes' => $stored['bytes'],
                'checksum_sha256' => $stored['checksum_sha256'],
                'confirmed' => true,
            ];

            return [
                'width' => $outInfo['width'],
                'height' => $outInfo['height'],
                'duration_ms' => $outInfo['duration_ms'],
                'captured_at' => $info['captured_at'],
                'remuxed' => (bool) $info['remuxable'],
                'variants' => $variants,
            ];
        } finally {
            foreach (glob($tmpDir.DIRECTORY_SEPARATOR.'*') ?: [] as $f) {
                @unlink($f);
            }
            @rmdir($tmpDir);
        }
    }
}
