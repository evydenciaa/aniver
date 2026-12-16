<?php
declare(strict_types=1);

namespace App\Modules\Media\Services;

use Illuminate\Support\Facades\DB;
use RuntimeException;

class StorageService
{
    public function root(): string
    {
        return rtrim((string) config('aniver.media.storage_root'), '/\\');
    }

    public function absolutePath(string $relativeKey): string
    {
        $clean = ltrim(str_replace('\\', '/', $relativeKey), '/');
        if ($clean === '' || str_contains($clean, '..') || str_contains($clean, "\0")) {
            throw new RuntimeException('Invalid storage key.');
        }

        return $this->root().DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $clean);
    }

    public function originalKey(int $eventId, string $publicId, string $ext): string
    {
        $safeExt = preg_replace('/[^a-z0-9]/', '', strtolower($ext)) ?: 'bin';

        return "originals/{$eventId}/{$publicId}.{$safeExt}";
    }

    public function variantKey(int $eventId, string $publicId, int $generation, string $variant, string $ext): string
    {
        $safeVar = preg_replace('/[^a-z0-9_]/', '', strtolower($variant));
        $safeExt = preg_replace('/[^a-z0-9]/', '', strtolower($ext)) ?: 'jpg';

        return "variants/{$eventId}/{$publicId}/g{$generation}/{$safeVar}.{$safeExt}";
    }

    public function ensureDirFor(string $absolutePath): void
    {
        $dir = dirname($absolutePath);
        if (!is_dir($dir) && !@mkdir($dir, 0770, true) && !is_dir($dir)) {
            throw new RuntimeException("Unable to create directory: {$dir}");
        }
    }

    public function atomicMoveIntoStorage(string $sourceAbsPath, string $destRelativeKey): array
    {
        if (!is_file($sourceAbsPath) || !is_readable($sourceAbsPath)) {
            throw new RuntimeException('Source file not readable.');
        }

        $destAbs = $this->absolutePath($destRelativeKey);
        $this->ensureDirFor($destAbs);

        $bytes = filesize($sourceAbsPath);
        if ($bytes === false || $bytes <= 0) {
            throw new RuntimeException('Empty source file.');
        }

        $sha256 = hash_file('sha256', $sourceAbsPath);
        if ($sha256 === false) {
            throw new RuntimeException('Failed hashing source file.');
        }

        $tmpDest = $destAbs.'.tmp.'.bin2hex(random_bytes(6));
        if (!@rename($sourceAbsPath, $tmpDest)) {
            if (!@copy($sourceAbsPath, $tmpDest)) {
                throw new RuntimeException('Failed moving file into private storage.');
            }
            @unlink($sourceAbsPath);
        }

        if (!@rename($tmpDest, $destAbs)) {
            @unlink($tmpDest);
            throw new RuntimeException('Failed atomic commit of stored file.');
        }

        return [
            'storage_key' => $destRelativeKey,
            'bytes' => $bytes,
            'checksum_sha256' => $sha256,
        ];
    }

    /**
     * Sniff real MIME and classify strictly from file bytes (never trust client filename or Content-Type).
     *
     * @return array{mime:string,kind:string,ext:string}
     */
    public function sniffAndValidate(string $absolutePath): array
    {
        if (!is_file($absolutePath) || !is_readable($absolutePath)) {
            throw new RuntimeException('unreadable_file');
        }

        $size = filesize($absolutePath);
        if ($size === false || $size <= 0) {
            throw new RuntimeException('empty_file');
        }

        $fh = fopen($absolutePath, 'rb');
        if ($fh === false) {
            throw new RuntimeException('unreadable_file');
        }
        $head = (string) fread($fh, 32);
        fclose($fh);

        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $detected = strtolower((string) $finfo->file($absolutePath));

        // Explicit rejection of SVG/HTML/XML/script/HEIC/RAW.
        if (str_contains($detected, 'svg') || str_contains($detected, 'xml') || str_contains($detected, 'html') || str_contains($detected, 'php')) {
            throw new RuntimeException('unsupported_mime');
        }

        // JPEG / MPO (Canon MPF starts with FF D8 FF)
        if (strlen($head) >= 3 && substr($head, 0, 3) === "\xFF\xD8\xFF") {
            return ['mime' => 'image/jpeg', 'kind' => 'image', 'ext' => 'jpg'];
        }

        // PNG
        if (strlen($head) >= 8 && substr($head, 0, 8) === "\x89PNG\r\n\x1A\n") {
            return ['mime' => 'image/png', 'kind' => 'image', 'ext' => 'png'];
        }

        // WebP (RIFF....WEBP)
        if (strlen($head) >= 12 && substr($head, 0, 4) === 'RIFF' && substr($head, 8, 4) === 'WEBP') {
            return ['mime' => 'image/webp', 'kind' => 'image', 'ext' => 'webp'];
        }

        // ISO BMFF (MP4 / MOV) -> offset 4 == 'ftyp', reject HEIC/HEIF/AVIF brands
        if (strlen($head) >= 12 && substr($head, 4, 4) === 'ftyp') {
            $brand = strtolower(substr($head, 8, 4));
            if (in_array($brand, ['heic', 'heix', 'hevc', 'mif1', 'msf1', 'avif'], true)) {
                throw new RuntimeException('unsupported_heif_brand');
            }
            if ($brand === 'qt  ') {
                return ['mime' => 'video/quicktime', 'kind' => 'video', 'ext' => 'mov'];
            }

            return ['mime' => 'video/mp4', 'kind' => 'video', 'ext' => 'mp4'];
        }

        throw new RuntimeException('unsupported_format:'.$detected);
    }

    public function reserveQuota(int $eventId, int $bytes): bool
    {
        if ($bytes <= 0) {
            return true;
        }

        $affected = DB::update(
            'UPDATE events SET used_bytes = used_bytes + ?, updated_at = NOW() WHERE id = ? AND used_bytes + ? <= quota_bytes',
            [$bytes, $eventId, $bytes]
        );

        return $affected === 1;
    }

    public function releaseQuota(int $eventId, int $bytes): void
    {
        if ($bytes <= 0) {
            return;
        }

        DB::update(
            'UPDATE events SET used_bytes = GREATEST(0, used_bytes - ?), updated_at = NOW() WHERE id = ?',
            [$bytes, $eventId]
        );
    }
}
