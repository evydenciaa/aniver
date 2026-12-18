<?php
declare(strict_types=1);

namespace App\Modules\Media\Services;

use App\Modules\Operations\Services\AuditLogService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

/**
 * Deliberately keep a minimal non-restorable DB tombstone (source id + sequence).
 * Filesystem deletion is idempotent and retried by the reconciler; no external I/O under DB locks.
 */
final class PermanentMediaPurge
{
    public function __construct(
        private readonly StorageService $storage,
        private readonly AuditLogService $audit,
    ) {}

    public function run(): int
    {
        $count = 0;
        $rows = DB::table('media')->whereNotNull('deleted_at')->whereNull('purged_at')
            ->orderBy('deleted_at')->limit(25)->get();
        foreach ($rows as $row) {
            if ($this->purgeRowSafely($row)) {
                $count++;
            }
        }
        return $count;
    }

    public function purgeByMediaId(int $mediaId): bool
    {
        $row = DB::table('media')
            ->where('id', $mediaId)
            ->whereNotNull('deleted_at')
            ->whereNull('purged_at')
            ->first();

        if ($row === null) {
            return false;
        }

        return $this->purgeRowSafely($row);
    }

    private function purgeRowSafely(object $row): bool
    {
        if ($this->hasActiveOrRecentSupersededRun((int) $row->id)) {
            return false;
        }

        $lock = Cache::lock('aniver_purge:'.((int) $row->id), 30);
        if (!$lock->get()) {
            return false;
        }

        try {
            if ($this->purge($row)) {
                $this->audit->record('editorial', 'purged', 'info', [], (int) $row->event_id, (string) $row->public_id);

                return true;
            }
        } catch (Throwable) {
            $this->audit->record('editorial', 'purge_retry', 'warning', ['error' => 'media_purge_pending'], (int) $row->event_id, (string) $row->public_id);
        } finally {
            try {
                $lock->release();
            } catch (Throwable) {
                // Lock already expired or released
            }
        }

        return false;
    }

    private function hasActiveOrRecentSupersededRun(int $mediaId): bool
    {
        // Defer purge if work is still active, leased, or had a retry whose superseded worker could still be finishing.
        return DB::table('processing_runs')
            ->where('media_id', $mediaId)
            ->where(static function ($q): void {
                $q->whereIn('state', ['pending', 'running', 'retrying'])
                    ->orWhere('lease_until', '>', now())
                    ->orWhere(static function ($sup): void {
                        $sup->where('attempts', '>', 1)
                            ->where('started_at', '>', now()->subMinutes(7));
                    });
            })
            ->exists();
    }

    private function purge(object $row): bool
    {
        $id = (string) $row->public_id;
        $event = (int) $row->event_id;
        if (!preg_match('/^[A-Za-z0-9_-]{1,40}$/D', $id) || $event < 1) {
            throw new RuntimeException('invalid_media_scope');
        }
        $root = realpath($this->storage->root());
        if ($root === false || !is_dir($root)) throw new RuntimeException('media_root_unavailable');

        // All generations and fenced attempts; exact original basename boundary prevents deleting a neighbor.
        $originalDir = $this->storage->absolutePath("originals/{$event}");
        $variantDir = $this->storage->absolutePath("variants/{$event}/{$id}");
        $this->assertPath($root, $originalDir);
        $this->assertPath($root, $variantDir);
        $originals = glob($originalDir.DIRECTORY_SEPARATOR.$id.'*');
        if ($originals === false || (is_dir($originalDir) && !is_readable($originalDir))) throw new RuntimeException('original_scan_failed');
        foreach ($originals as $file) {
            $name = basename($file);
            if (preg_match('/^'.preg_quote($id, '/').'(?:_f[0-9]+)?\.[a-z0-9]+(?:\.tmp\.[a-f0-9]+)?$/iD', $name)) {
                $this->removeFile($file);
            }
        }
        $this->removeTree($variantDir);

        $source = DB::table('media_sources')->where('id', $row->source_id)->first();
        if ($source?->whatsapp_inbox_id !== null) {
            $spool = DB::table('inbox_messages')->where('id', $source->whatsapp_inbox_id)->value('spool_key');
            if (is_string($spool) && preg_match('#^spool/whatsapp/[a-z0-9]+\.bin$#D', $spool)) {
                $path = $this->storage->absolutePath($spool);
                $this->assertPath($root, dirname($path));
                if (is_file($path) || is_link($path)) $this->removeFile($path);
            }
        }

        // A recorded original outside its own namespace must not silently be marked erased.
        if ((int) $row->bytes > 0 && $row->storage_key) {
            $key = (string) $row->storage_key;
            if (!preg_match('#^originals/'.$event.'/'.preg_quote($id, '#').'(?:_f[0-9]+)?\.[a-z0-9]+$#iD', $key)) {
                throw new RuntimeException('unexpected_original_key');
            }
            if (file_exists($this->storage->absolutePath($key))) throw new RuntimeException('original_still_present');
        }
        return DB::transaction(function () use ($row, $source, $event): bool {
            $locked = DB::table('media')->where('id', $row->id)->lockForUpdate()->first();
            if ($locked === null || $locked->deleted_at === null || $locked->purged_at !== null) return false;
            DB::table('media_variants')->where('media_id', $row->id)->delete();
            DB::table('processing_runs')->where('media_id', $row->id)->delete();
            if ($source?->upload_file_id !== null) {
                DB::table('upload_files')->where('id', $source->upload_file_id)->update([
                    'storage_key' => null, 'checksum_sha256' => null,
                    'original_name_private' => '[excluído]', 'error_message' => null, 'updated_at' => now(),
                ]);
            } elseif ($source?->whatsapp_inbox_id !== null) {
                DB::table('inbox_messages')->where('id', $source->whatsapp_inbox_id)->update([
                    'spool_key' => null, 'media_ref_encrypted' => null, 'media_ref_expires_at' => null,
                    'caption' => null, 'updated_at' => now(),
                ]);
            }
            // The original's charged bytes are released exactly once, after actual deletion.
            $this->storage->releaseQuota($event, (int) $locked->bytes);
            DB::table('media')->where('id', $row->id)->update([
                'storage_key' => '', 'bytes' => 0, 'checksum_sha256' => null, 'mime' => null,
                'width' => null, 'height' => null, 'duration_ms' => null, 'captured_at' => null,
                'purged_at' => now(), 'updated_at' => now(),
            ]);
            return true;
        }, 5);
    }

    private function assertPath(string $root, string $path): void
    {
        // Refuse symlinked ancestors or a location not under the configured root.
        $prefix = rtrim($this->storage->root(), DIRECTORY_SEPARATOR).DIRECTORY_SEPARATOR;
        if (!str_starts_with($path, $prefix)) throw new RuntimeException('path_outside_media_root');
        $current = rtrim($this->storage->root(), DIRECTORY_SEPARATOR);
        foreach (explode(DIRECTORY_SEPARATOR, substr($path, strlen($prefix))) as $part) {
            $current .= DIRECTORY_SEPARATOR.$part;
            if (is_link($current)) throw new RuntimeException('symlinked_media_path');
            if (file_exists($current)) {
                $real = realpath($current);
                if ($real === false || !str_starts_with($real, $root.DIRECTORY_SEPARATOR)) {
                    throw new RuntimeException('path_outside_media_root');
                }
            }
        }
    }

    private function removeFile(string $file): void
    {
        if ((is_file($file) || is_link($file)) && !@unlink($file) && (file_exists($file) || is_link($file))) {
            throw new RuntimeException('media_unlink_failed');
        }
    }

    private function removeTree(string $path): void
    {
        if (!is_dir($path)) return;
        $iterator = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($path, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::CHILD_FIRST
        );
        foreach ($iterator as $file) {
            $target = $file->getPathname();
            if ($file->isLink() || !$file->isDir()) $this->removeFile($target);
            elseif (!@rmdir($target) && is_dir($target)) throw new RuntimeException('media_rmdir_failed');
        }
        if (!@rmdir($path) && is_dir($path)) throw new RuntimeException('media_rmdir_failed');
    }
}
