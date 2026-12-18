<?php
declare(strict_types=1);

namespace App\Modules\Upload\Services;

use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Processing\Jobs\ProcessMediaJob;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

class UploadService
{
    public function __construct(
        private readonly StorageService $storage,
        private readonly AuditLogService $audit,
        private readonly SafeQueueDispatcher $dispatcher,
    ) {}

    public function signToken(int $eventId, int $actorId, string $batchPublicId, string $filePublicId): string
    {
        $exp = time() + 14400; // 4h
        $payload = base64_encode(json_encode([
            'e' => $eventId,
            'a' => $actorId,
            'b' => $batchPublicId,
            'f' => $filePublicId,
            'exp' => $exp,
        ], JSON_THROW_ON_ERROR));
        $sig = hash_hmac('sha256', $payload, $this->signingKey());

        return $payload.'.'.$sig;
    }

    public function verifyToken(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2) {
            return null;
        }
        [$payload, $sig] = $parts;
        $expected = hash_hmac('sha256', $payload, $this->signingKey());
        if (!hash_equals($expected, $sig)) {
            return null;
        }
        $decoded = json_decode((string) base64_decode($payload, true), true);
        if (!is_array($decoded) || (int) ($decoded['exp'] ?? 0) < time()) {
            return null;
        }

        return $decoded;
    }

    /**
     * Finalize an uploaded file from spool into private originals storage and enqueue processing.
     * Strictly idempotent under concurrent tusd post-finish deliveries.
     */
    public function finalizeUploadedFile(string $uploadFilePublicId, string $spoolAbsPath, ?string $tusId = null): array
    {
        $file = DB::table('upload_files')->where('public_id', $uploadFilePublicId)->first();
        if ($file === null) {
            throw new RuntimeException('upload_file_not_found');
        }

        // Fast idempotency & cancellation check before moving spool bytes
        if ((string) $file->state === 'canceled') {
            if (is_file($spoolAbsPath)) {
                @unlink($spoolAbsPath);
            }
            if (is_file($spoolAbsPath.'.info')) {
                @unlink($spoolAbsPath.'.info');
            }

            return [
                'upload_file_id' => $file->public_id,
                'media_id' => null,
                'state' => 'canceled',
                'canceled' => true,
                'deduplicated' => false,
            ];
        }

        $existingSource = DB::table('media_sources')->where('upload_file_id', (int) $file->id)->first();
        if ($existingSource !== null) {
            $existingMedia = DB::table('media')->where('source_id', (int) $existingSource->id)->first();
            if ($existingMedia !== null) {
                return [
                    'upload_file_id' => $file->public_id,
                    'media_id' => $existingMedia->public_id,
                    'state' => $file->state,
                    'deduplicated' => true,
                ];
            }
        }

        if (!is_file($spoolAbsPath)) {
            throw new RuntimeException('spool_file_missing');
        }

        $actualBytes = filesize($spoolAbsPath);
        if ($actualBytes === false || $actualBytes <= 0 || $actualBytes !== (int) $file->declared_bytes) {
            $this->markFileFailed((int) $file->id, (int) $file->event_id, (int) $file->declared_bytes, 'size_mismatch', 'Tamanho recebido diverge do declarado.');
            @unlink($spoolAbsPath);
            throw new RuntimeException('size_mismatch');
        }

        try {
            $sniff = $this->storage->sniffAndValidate($spoolAbsPath);
        } catch (RuntimeException $e) {
            $this->markFileFailed((int) $file->id, (int) $file->event_id, (int) $file->declared_bytes, 'invalid_format', $e->getMessage());
            @unlink($spoolAbsPath);
            throw $e;
        }

        $maxBytes = $sniff['kind'] === 'video'
            ? (int) config('aniver.limits.max_video_bytes')
            : (int) config('aniver.limits.max_image_bytes');
        if ($actualBytes > $maxBytes) {
            $this->markFileFailed((int) $file->id, (int) $file->event_id, (int) $file->declared_bytes, 'file_too_large', 'Arquivo excede o limite permitido.');
            @unlink($spoolAbsPath);
            throw new RuntimeException('file_too_large');
        }

        $mediaPublicId = strtolower((string) Str::ulid());
        $destKey = $this->storage->originalKey((int) $file->event_id, $mediaPublicId, $sniff['ext']);
        $stored = $this->storage->atomicMoveIntoStorage($spoolAbsPath, $destKey);

        // Remove tusd .info sidecar if present
        if (is_file($spoolAbsPath.'.info')) {
            @unlink($spoolAbsPath.'.info');
        }

        $preWallOnly = (bool) ($file->wall_only ?? false);

        $committed = DB::transaction(function () use ($file, $tusId, $sniff, $mediaPublicId, $stored, $preWallOnly): array {
            // Preserve strict lock order (event_counters -> upload_files -> media -> media_editorial) when allocating feature_sequence
            $counter = $preWallOnly
                ? DB::table('event_counters')->where('event_id', (int) $file->event_id)->lockForUpdate()->first()
                : null;

            $lockedFile = DB::table('upload_files')->where('id', (int) $file->id)->lockForUpdate()->first();
            if ($lockedFile === null) {
                throw new RuntimeException('upload_file_not_found');
            }

            // Serialize against concurrent cancelFile()/postTerminate(): NEVER resurrect a canceled upload whose quota was already released!
            if ((string) $lockedFile->state === 'canceled') {
                return [
                    'media_db_id' => null,
                    'media_public_id' => null,
                    'kind' => $sniff['kind'],
                    'wall_only' => false,
                    'created' => false,
                    'canceled' => true,
                ];
            }

            $existingSource = DB::table('media_sources')->where('upload_file_id', (int) $lockedFile->id)->first();
            if ($existingSource !== null) {
                $existingMedia = DB::table('media')->where('source_id', (int) $existingSource->id)->first();
                return [
                    'media_db_id' => (int) $existingMedia->id,
                    'media_public_id' => (string) $existingMedia->public_id,
                    'kind' => (string) $existingMedia->media_type,
                    'wall_only' => (bool) ($lockedFile->wall_only ?? false),
                    'created' => false,
                    'canceled' => false,
                ];
            }

            $isWallOnly = (bool) ($lockedFile->wall_only ?? false);
            $featureSeq = null;
            if ($isWallOnly) {
                if ($counter === null) {
                    $counter = DB::table('event_counters')->where('event_id', (int) $lockedFile->event_id)->lockForUpdate()->first();
                }
                $featureSeq = ((int) ($counter->last_feature_seq ?? 0)) + 1;
                if ($counter !== null) {
                    DB::table('event_counters')->where('event_id', (int) $lockedFile->event_id)->update([
                        'last_feature_seq' => $featureSeq,
                        'updated_at' => now(),
                    ]);
                }
            }

            $sourceId = DB::table('media_sources')->insertGetId([
                'event_id' => (int) $lockedFile->event_id,
                'kind' => 'manual',
                'upload_file_id' => (int) $lockedFile->id,
                'whatsapp_inbox_id' => null,
                'created_at' => now(),
            ]);

            $mediaDbId = DB::table('media')->insertGetId([
                'public_id' => $mediaPublicId,
                'event_id' => (int) $lockedFile->event_id,
                'source_id' => $sourceId,
                'media_type' => $sniff['kind'],
                'mime' => $sniff['mime'],
                'bytes' => $stored['bytes'],
                'storage_key' => $stored['storage_key'],
                'checksum_sha256' => $stored['checksum_sha256'],
                'processing_status' => 'queued',
                'safety_status' => 'pending',
                'active_generation' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            // Classify wall_only (featured=true) BEFORE processing & publication so it NEVER enters the public gallery transiently.
            DB::table('media_editorial')->insert([
                'media_id' => $mediaDbId,
                'hidden' => false,
                'featured' => $isWallOnly,
                'feature_sequence' => $featureSeq,
                'featured_at' => $isWallOnly ? now() : null,
                'revision' => 0,
                'updated_at' => now(),
            ]);

            DB::table('processing_runs')->insert([
                'media_id' => $mediaDbId,
                'stage' => 'process',
                'generation' => 1,
                'state' => 'pending',
                'attempts' => 0,
                'fencing_token' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            DB::table('upload_files')->where('id', (int) $lockedFile->id)->update([
                'tus_id' => $tusId ?: $lockedFile->tus_id,
                'received_bytes' => $stored['bytes'],
                'checksum_sha256' => $stored['checksum_sha256'],
                'storage_key' => $stored['storage_key'],
                'state' => 'received',
                'finalized_at' => now(),
                'updated_at' => now(),
            ]);

            return [
                'media_db_id' => $mediaDbId,
                'media_public_id' => $mediaPublicId,
                'kind' => $sniff['kind'],
                'wall_only' => $isWallOnly,
                'created' => true,
            ];
        });

        if (!empty($committed['canceled'])) {
            // File was canceled while spool move was in flight: clean up moved file without double-releasing quota
            @unlink($this->storage->absolutePath($stored['storage_key']));
            $this->audit->record('upload', 'finalize_aborted_canceled', 'info', [
                'bytes' => $stored['bytes'],
            ], (int) $file->event_id, actorId: (int) $file->actor_id);

            return [
                'upload_file_id' => $uploadFilePublicId,
                'media_id' => null,
                'state' => 'canceled',
                'canceled' => true,
                'deduplicated' => false,
            ];
        }

        if ($committed['created']) {
            self::syncBatchState((int) $file->batch_id);
            $this->audit->record('upload', 'finalized', 'info', [
                'media_type' => $committed['kind'],
                'mime' => $sniff['mime'],
                'bytes' => $stored['bytes'],
                'wall_only' => (bool) ($committed['wall_only'] ?? false),
            ], (int) $file->event_id, $committed['media_public_id'], actorId: (int) $file->actor_id);

            $queue = $committed['kind'] === 'video' ? 'video' : 'manual-photo';
            $this->dispatcher->dispatch(
                new ProcessMediaJob($committed['media_db_id'], 1),
                $queue,
                'processing',
                (int) $file->event_id,
                $committed['media_public_id'],
            );
        }

        return [
            'upload_file_id' => $uploadFilePublicId,
            'media_id' => $committed['media_public_id'],
            'state' => 'received',
            'deduplicated' => !$committed['created'],
        ];
    }

    /**
     * Recompute upload_batches.state cleanly when files transition to terminal states.
     */
    public static function syncBatchState(int $batchId): void
    {
        $counts = DB::table('upload_files')
            ->where('batch_id', $batchId)
            ->selectRaw('state, COUNT(*)::int as total')
            ->groupBy('state')
            ->pluck('total', 'state')
            ->all();

        if ($counts === []) {
            return;
        }

        $uploading = (int) ($counts['selected'] ?? 0) + (int) ($counts['uploading'] ?? 0);
        $processing = (int) ($counts['received'] ?? 0) + (int) ($counts['processing'] ?? 0);
        $published = (int) ($counts['published'] ?? 0);
        $failed = (int) ($counts['failed'] ?? 0);
        $canceled = (int) ($counts['canceled'] ?? 0);

        if ($uploading > 0) {
            $nextState = 'uploading';
        } elseif ($processing > 0) {
            $nextState = 'processing';
        } elseif ($failed > 0) {
            $nextState = 'partial_failed';
        } elseif ($published > 0) {
            $nextState = 'completed';
        } elseif ($canceled > 0) {
            $nextState = 'canceled';
        } else {
            return;
        }

        DB::table('upload_batches')
            ->where('id', $batchId)
            ->where('state', '!=', $nextState)
            ->update(['state' => $nextState, 'updated_at' => now()]);
    }

    private function markFileFailed(int $fileId, int $eventId, int $reservedBytes, string $code, string $message): void
    {
        $batchId = null;
        DB::transaction(function () use ($fileId, $eventId, $reservedBytes, $code, $message, &$batchId): void {
            $file = DB::table('upload_files')->where('id', $fileId)->first(['batch_id']);
            $batchId = $file ? (int) $file->batch_id : null;
            $updated = DB::table('upload_files')
                ->where('id', $fileId)
                ->whereNotIn('state', ['published', 'failed', 'canceled'])
                ->update([
                    'state' => 'failed',
                    'error_code' => $code,
                    'error_message' => mb_substr($message, 0, 240),
                    'updated_at' => now(),
                ]);
            if ($updated === 1) {
                $this->storage->releaseQuota($eventId, $reservedBytes);
                $this->audit->record('upload', 'failed', 'warning', [
                    'error_code' => $code,
                    'detail' => mb_substr($message, 0, 200),
                    'declared_bytes' => $reservedBytes,
                ], $eventId);
            }
        });
        if ($batchId !== null) {
            self::syncBatchState($batchId);
        }
    }

    private function signingKey(): string
    {
        $secret = (string) config('aniver.tus.hook_secret');
        if ($secret === '') {
            $secret = (string) config('app.key');
        }

        return hash('sha256', 'aniver-upload-token:'.$secret);
    }
}
