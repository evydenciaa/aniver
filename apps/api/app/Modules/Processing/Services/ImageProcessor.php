<?php
declare(strict_types=1);

namespace App\Modules\Processing\Services;

use App\Modules\Media\Services\StorageService;
use DateTimeImmutable;
use DateTimeZone;
use RuntimeException;
use Symfony\Component\Process\Process;

/**
 * Production image processor backed by libvips (vipsthumbnail / vipsheader).
 * Handles Canon EOS R6 Mark II 24MP JPEG/MPF (frame 0), EXIF auto-orient once,
 * ICC -> sRGB conversion, metadata stripping, and never crops or upscales.
 */
class ImageProcessor
{
    public const PROFILES = [
        'thumb_320' => ['box' => '320x320', 'q' => 82, 'subsample_off' => false],
        'thumb_640' => ['box' => '640x640', 'q' => 84, 'subsample_off' => false],
        'feed_960' => ['box' => '960x960', 'q' => 88, 'subsample_off' => false],
        'gallery_1600' => ['box' => '1600x1600', 'q' => 90, 'subsample_off' => false],
        'wall_1920' => ['box' => '1920x1080', 'q' => 92, 'subsample_off' => true],
    ];

    public const POSTER_PROFILES = [
        'poster_320' => ['box' => '320x320', 'q' => 80, 'subsample_off' => false],
        'poster_640' => ['box' => '640x640', 'q' => 82, 'subsample_off' => false],
        'poster_960' => ['box' => '960x960', 'q' => 86, 'subsample_off' => false],
        'poster_1600' => ['box' => '1600x1600', 'q' => 88, 'subsample_off' => false],
    ];

    public function __construct(
        private readonly StorageService $storage,
    ) {}

    /**
     * Inspect image header without full pixel decode; enforce pixel limit before processing.
     *
     * @return array{width:int,height:int,orientation:int,has_icc:bool,color_space:string}
     */
    public function probeHeader(string $absolutePath): array
    {
        $bin = (string) config('aniver.media.vips_header_bin', 'vipsheader');
        $proc = $this->runProcess([$bin, '-a', $absolutePath], 15);
        $out = $proc->getOutput();

        $width = $this->extractIntField($out, 'width');
        $height = $this->extractIntField($out, 'height');
        if ($width <= 0 || $height <= 0) {
            throw new RuntimeException('invalid_image_geometry');
        }

        $maxPixels = (int) config('aniver.limits.max_image_pixels', 100_000_000);
        if ($width * $height > $maxPixels) {
            throw new RuntimeException('image_exceeds_pixel_limit');
        }

        $orientation = 1;
        if (preg_match('/^orientation:\s*(\d+)/m', $out, $m)) {
            $orientation = (int) $m[1];
        }

        $hasIcc = preg_match('/^icc-profile-data:/m', $out) === 1;
        $colorSpace = 'unknown';
        if (preg_match('/exif-ifd2-ColorSpace:\s*1\b/i', $out)) {
            $colorSpace = 'srgb';
        } elseif (preg_match('/exif-ifd2-ColorSpace:\s*65535\b/i', $out)) {
            $colorSpace = 'uncalibrated';
        } elseif (preg_match('/interpretation:\s*(srgb|b-w|grey16|rgb)/i', $out)) {
            $colorSpace = 'srgb';
        }

        // Oriented dimensions
        if (in_array($orientation, [5, 6, 7, 8], true)) {
            [$width, $height] = [$height, $width];
        }

        $capturedAt = $this->extractExifCapturedAt($out);

        return [
            'width' => $width,
            'height' => $height,
            'orientation' => $orientation,
            'has_icc' => $hasIcc,
            'color_space' => $colorSpace,
            'captured_at' => $capturedAt,
        ];
    }

    private function extractExifCapturedAt(string $vipsHeaderOut): ?string
    {
        $raw = null;
        if (preg_match('/^exif-ifd2-DateTimeOriginal:\s*([0-9]{4}:[0-9]{2}:[0-9]{2}\s+[0-9]{2}:[0-9]{2}:[0-9]{2})/m', $vipsHeaderOut, $m)) {
            $raw = $m[1];
        } elseif (preg_match('/^exif-ifd0-DateTime:\s*([0-9]{4}:[0-9]{2}:[0-9]{2}\s+[0-9]{2}:[0-9]{2}:[0-9]{2})/m', $vipsHeaderOut, $m)) {
            $raw = $m[1];
        }
        if ($raw === null || str_starts_with($raw, '0000:')) {
            return null;
        }
        $tz = new DateTimeZone('America/Sao_Paulo');
        if (preg_match('/^exif-ifd2-OffsetTimeOriginal:\s*([+-][0-9]{2}:[0-9]{2}|Z)/m', $vipsHeaderOut, $om)) {
            try {
                $tz = new DateTimeZone($om[1]);
            } catch (\Throwable) {
                $tz = new DateTimeZone('America/Sao_Paulo');
            }
        }
        $dt = DateTimeImmutable::createFromFormat('Y:m:d H:i:s', $raw, $tz);
        if ($dt === false) {
            return null;
        }
        $year = (int) $dt->format('Y');
        if ($year < 2000 || $year > 2100) {
            return null;
        }

        return $dt->setTimezone(new DateTimeZone('UTC'))->format(DATE_ATOM);
    }

    /**
     * Generate all requested variants from a source image into versioned storage paths.
     *
     * @param array<string, array{box:string,q:int,subsample_off:bool}> $profiles
     * @return array{width:int,height:int,variants:array<int, array<string, mixed>>}
     */
    public function generateVariants(
        string $sourceAbsPath,
        int $eventId,
        string $publicId,
        int $generation,
        array $profiles = self::PROFILES,
        int $fencingToken = 0,
    ): array {
        $meta = $this->probeHeader($sourceAbsPath);
        if (!$meta['has_icc'] && $meta['color_space'] === 'uncalibrated' && config('aniver.media.unknown_color_policy') === 'quarantine') {
            throw new RuntimeException('unknown_color_profile');
        }

        $thumbBin = (string) config('aniver.media.vipsthumbnail_bin', 'vipsthumbnail');
        $iccPath = (string) config('aniver.media.srgb_icc_path', '/usr/share/color/icc/colord/sRGB.icc');
        $hasSrgbIcc = $iccPath !== '' && is_file($iccPath);
        $timeout = (int) config('aniver.media.process_timeout_image', 60);

        $tmpDir = $this->storage->absolutePath('tmp/img_'.$publicId.'_g'.$generation.'_'.bin2hex(random_bytes(4)));
        @mkdir($tmpDir, 0770, true);

        $variants = [];
        try {
            // Stage 1: Single 24MP decode + MPF frame-0 + EXIF auto-orient + ICC->sRGB into fast uncompressed .v master.
            // Eliminates 4 redundant 24MP JPEG decodes and 4 redundant lcms2 ICC conversions per photo.
            $masterPath = $tmpDir.DIRECTORY_SEPARATOR.'master.v';
            $masterCmd = [
                $thumbBin,
                $sourceAbsPath,
                '--size=1920x1920>',
                '--intent=perceptual',
                '--output='.$masterPath,
            ];
            if ($hasSrgbIcc) {
                $masterCmd[] = '--eprofile='.$iccPath;
                if (!$meta['has_icc']) {
                    $masterCmd[] = '--iprofile='.$iccPath;
                }
            }
            $this->runProcess($masterCmd, $timeout);

            $stage2Input = (is_file($masterPath) && filesize($masterPath) > 0) ? $masterPath : $sourceAbsPath;
            $needsIccInStage2 = $stage2Input === $sourceAbsPath;

            // Stage 2: Derive all 5 profiles from the already-oriented sRGB 1920px master.
            foreach ($profiles as $variantKey => $cfg) {
                $tmpOut = $tmpDir.DIRECTORY_SEPARATOR.$variantKey.'.jpg';
                $saveOpts = [
                    'Q='.$cfg['q'],
                    'optimize_coding=true',
                    'strip=true',
                ];
                if ($cfg['subsample_off']) {
                    $saveOpts[] = 'subsample_mode=off';
                }
                if ($hasSrgbIcc) {
                    $saveOpts[] = 'profile='.$iccPath;
                }

                $cmd = [
                    $thumbBin,
                    $stage2Input,
                    '--size='.$cfg['box'].'>',
                    '--intent=perceptual',
                    '--output='.$tmpOut.'['.implode(',', $saveOpts).']',
                ];

                if ($needsIccInStage2 && $hasSrgbIcc) {
                    $cmd[] = '--eprofile='.$iccPath;
                    if (!$meta['has_icc']) {
                        $cmd[] = '--iprofile='.$iccPath;
                    }
                }

                $this->runProcess($cmd, $timeout);

                if (!is_file($tmpOut) || filesize($tmpOut) <= 0) {
                    throw new RuntimeException("variant_generation_failed:{$variantKey}");
                }

                // Read output dimensions in-process (avoids 5 extra vipsheader fork+exec spawns per photo)
                $imgSize = @getimagesize($tmpOut);
                if (is_array($imgSize) && ($imgSize[0] ?? 0) > 0 && ($imgSize[1] ?? 0) > 0) {
                    $vWidth = (int) $imgSize[0];
                    $vHeight = (int) $imgSize[1];
                } else {
                    $vMeta = $this->probeHeader($tmpOut);
                    $vWidth = $vMeta['width'];
                    $vHeight = $vMeta['height'];
                }

                $destKey = $this->storage->variantKey($eventId, $publicId, $generation, $variantKey, 'jpg', $fencingToken);
                $stored = $this->storage->atomicMoveIntoStorage($tmpOut, $destKey);

                $variants[] = [
                    'variant_key' => $variantKey,
                    'generation' => $generation,
                    'storage_key' => $stored['storage_key'],
                    'mime' => 'image/jpeg',
                    'width' => $vWidth,
                    'height' => $vHeight,
                    'bytes' => $stored['bytes'],
                    'checksum_sha256' => $stored['checksum_sha256'],
                    'confirmed' => true,
                ];
            }
        } finally {
            foreach (glob($tmpDir.DIRECTORY_SEPARATOR.'*') ?: [] as $f) {
                @unlink($f);
            }
            @rmdir($tmpDir);
        }

        return [
            'width' => $meta['width'],
            'height' => $meta['height'],
            'captured_at' => $meta['captured_at'],
            'variants' => $variants,
        ];
    }

    private function extractIntField(string $output, string $field): int
    {
        if (preg_match('/^'.preg_quote($field, '/').':\s*(\d+)/m', $output, $m)) {
            return (int) $m[1];
        }

        return 0;
    }

    private function runProcess(array $cmd, int $timeout): Process
    {
        $env = [
            'VIPS_CONCURRENCY' => (string) config('aniver.media.vips_concurrency', 1),
            'VIPS_DISC_THRESHOLD' => '64m',
            'VIPS_NOVECTOR' => '0',
        ];
        $process = new Process($cmd, null, $env, null, (float) $timeout);
        $process->run();
        if (!$process->isSuccessful()) {
            $err = trim($process->getErrorOutput() ?: $process->getOutput());
            throw new RuntimeException('vips_failed:'.mb_substr($err, 0, 240));
        }

        return $process;
    }
}
