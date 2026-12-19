<?php
declare(strict_types=1);

namespace App\Modules\Processing\Jobs;

use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Processing\Services\ImageProcessor;
use App\Modules\Processing\Services\VideoProcessor;
use App\Modules\Publication\Services\PublisherService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

class ProcessMediaJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;
    public int $timeout = 360;

    public function __construct(
        public readonly int $mediaId,
        public readonly int $generation = 1,
    ) {}

    public function handle(
        StorageService $storage,
        ImageProcessor $images,
        VideoProcessor $videos,
        PublisherService $publisher,
        AuditLogService $audit,
    ): void {
        // 1. Acquire lease & fencing token with short transaction (NO external I/O under lock!)
        $claimed = DB::transaction(function (): ?array {
            $media = DB::table('media')->where('id', $this->mediaId)->lockForUpdate()->first();
            if ($media === null || $media->deleted_at !== null) {
                return null;
            }
            if ($this->generation < (int) $media->active_generation) {
                return null;
            }

            $run = DB::table('processing_runs')
                ->where('media_id', $this->mediaId)
                ->where('stage', 'process')
                ->where('generation', $this->generation)
                ->lockForUpdate()
                ->first();

            if ($run !== null && $run->state === 'succeeded') {
                return null;
            }
            if ($run !== null && $run->state === 'running' && $run->lease_until !== null && now()->lt($run->lease_until)) {
                return null;
            }

            $fencing = (int) ($run->fencing_token ?? 0) + 1;
            $attempts = (int) ($run->attempts ?? 0) + 1;
            $leaseSeconds = $media->media_type === 'video' ? 360 : 90;

            if ($run === null) {
                DB::table('processing_runs')->insert([
                    'media_id' => $this->mediaId,
                    'stage' => 'process',
                    'generation' => $this->generation,
                    'state' => 'running',
                    'attempts' => $attempts,
                    'lease_until' => now()->addSeconds($leaseSeconds),
                    'fencing_token' => $fencing,
                    'started_at' => now(),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            } else {
                DB::table('processing_runs')->where('id', $run->id)->update([
                    'state' => 'running',
                    'attempts' => $attempts,
                    'lease_until' => now()->addSeconds($leaseSeconds),
                    'fencing_token' => $fencing,
                    'started_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            DB::table('media')->where('id', $this->mediaId)->update([
                'processing_status' => 'processing',
                'updated_at' => now(),
            ]);

            $source = DB::table('media_sources')->where('id', (int) $media->source_id)->first();
            if ($source !== null && $source->kind === 'manual' && $source->upload_file_id !== null) {
                DB::table('upload_files')
                    ->where('id', (int) $source->upload_file_id)
                    ->whereIn('state', ['received', 'processing'])
                    ->update(['state' => 'processing', 'updated_at' => now()]);
            }

            $queueWaitMs = ($run !== null && $run->created_at)
                ? max(0, (int) round(Carbon::parse((string) $run->created_at)->diffInMilliseconds(now())))
                : ($media->created_at ? max(0, (int) round(Carbon::parse((string) $media->created_at)->diffInMilliseconds(now()))) : null);

            return [
                'media' => $media,
                'source' => $source,
                'fencing_token' => $fencing,
                'queue_wait_ms' => $queueWaitMs,
            ];
        });

        if ($claimed === null) {
            return;
        }

        $media = $claimed['media'];
        $source = $claimed['source'];
        $fencing = $claimed['fencing_token'];
        $queueWaitMs = $claimed['queue_wait_ms'] ?? null;
        $startedAt = microtime(true);

        $shouldPublish = false;
        $committedProcessing = false;

        try {
            // 2. Heavy CPU/IO processing OUTSIDE any DB lock!
            $absSource = $storage->absolutePath((string) $media->storage_key);
            $sniff = $storage->sniffAndValidate($absSource);

            if ($sniff['kind'] === 'video') {
                $res = $videos->process($absSource, (int) $media->event_id, (string) $media->public_id, $this->generation, $fencing);
            } else {
                $res = $images->generateVariants($absSource, (int) $media->event_id, (string) $media->public_id, $this->generation, ImageProcessor::PROFILES, $fencing);
                $res['duration_ms'] = null;
            }

            $durationMs = (int) round((microtime(true) - $startedAt) * 1000);

            // 3. Commit variants & state using fencing token CAS (stale worker cannot overwrite!)
            $commitResult = DB::transaction(function () use ($media, $source, $fencing, $sniff, $res, $durationMs): array {
                $run = DB::table('processing_runs')
                    ->where('media_id', $this->mediaId)
                    ->where('stage', 'process')
                    ->where('generation', $this->generation)
                    ->lockForUpdate()
                    ->first();

                if ($run === null || (int) $run->fencing_token !== $fencing) {
                    return ['committed' => false, 'should_publish' => false]; // Lost lease to newer worker!
                }

                $currentMedia = DB::table('media')->where('id', $this->mediaId)->lockForUpdate()->first();
                if ($currentMedia === null || $this->generation < (int) $currentMedia->active_generation) {
                    return ['committed' => false, 'should_publish' => false];
                }

                foreach ($res['variants'] as $v) {
                    DB::table('media_variants')->upsert([
                        'media_id' => $this->mediaId,
                        'variant_key' => $v['variant_key'],
                        'generation' => $v['generation'],
                        'storage_key' => $v['storage_key'],
                        'mime' => $v['mime'],
                        'width' => $v['width'],
                        'height' => $v['height'],
                        'bytes' => $v['bytes'],
                        'checksum_sha256' => $v['checksum_sha256'],
                        'confirmed' => true,
                        'created_at' => now(),
                    ], ['media_id', 'variant_key', 'generation'], [
                        'storage_key', 'mime', 'width', 'height', 'bytes', 'checksum_sha256', 'confirmed',
                    ]);
                }

                $event = DB::table('events')->where('id', (int) $media->event_id)->first();
                $autoApprove = true;
                if ($source !== null && $source->kind === 'manual') {
                    $batchPolicy = DB::table('upload_files')
                        ->join('upload_batches', 'upload_batches.id', '=', 'upload_files.batch_id')
                        ->where('upload_files.id', (int) $source->upload_file_id)
                        ->value('upload_batches.policy');
                    $autoApprove = $batchPolicy !== 'manual_review' || (bool) ($event->manual_auto_publish ?? true);
                } elseif ($source !== null && $source->kind === 'whatsapp') {
                    $autoApprove = (bool) ($event->whatsapp_auto_publish ?? true);
                }

                // Never override an explicit rejected/quarantined safety decision
                $nextSafety = $currentMedia->safety_status === 'pending'
                    ? ($autoApprove ? 'approved' : 'pending')
                    : $currentMedia->safety_status;

                DB::table('media')->where('id', $this->mediaId)->update([
                    'media_type' => $sniff['kind'],
                    'mime' => $sniff['mime'],
                    'width' => $res['width'],
                    'height' => $res['height'],
                    'duration_ms' => $res['duration_ms'],
                    'captured_at' => $res['captured_at'] ?? $currentMedia->captured_at,
                    'processing_status' => 'ready',
                    'safety_status' => $nextSafety,
                    'active_generation' => $this->generation,
                    'error_code' => null,
                    'updated_at' => now(),
                ]);

                DB::table('processing_runs')->where('id', $run->id)->update([
                    'state' => 'succeeded',
                    'lease_until' => null,
                    'finished_at' => now(),
                    'duration_ms' => $durationMs,
                    'error_code' => null,
                    'error_detail' => null,
                    'updated_at' => now(),
                ]);

                if ($source !== null && $source->kind === 'whatsapp' && $source->whatsapp_inbox_id !== null) {
                    DB::table('inbox_messages')
                        ->where('id', (int) $source->whatsapp_inbox_id)
                        ->update(['status' => 'processed', 'updated_at' => now()]);
                }

                return ['committed' => true, 'should_publish' => $nextSafety === 'approved'];
            });

            $committedProcessing = (bool) $commitResult['committed'];
            $shouldPublish = (bool) $commitResult['should_publish'];

            if ($committedProcessing) {
                $audit->record('processing', 'succeeded', 'info', [
                    'media_type' => $sniff['kind'],
                    'mime' => $sniff['mime'],
                    'width' => $res['width'],
                    'height' => $res['height'],
                    'duration_ms_media' => $res['duration_ms'],
                    'has_captured_at' => !empty($res['captured_at']),
                    'variant_count' => count($res['variants']),
                    'source_kind' => $source?->kind ?? 'unknown',
                    'generation' => $this->generation,
                    'fencing_token' => $fencing,
                    'queue_wait_ms' => $queueWaitMs,
                ], (int) $media->event_id, (string) $media->public_id, $source?->whatsapp_inbox_id ? (int) $source->whatsapp_inbox_id : null, durationMs: $durationMs);
            } else {
                // Lost fencing token to a newer worker: clean up only our isolated attempt directory
                $storage->deleteAttemptVariants((int) $media->event_id, (string) $media->public_id, $this->generation, $fencing);
                $audit->record('processing', 'fenced_out', 'warning', [
                    'generation' => $this->generation,
                    'fencing_token' => $fencing,
                    'source_kind' => $source?->kind ?? 'unknown',
                ], (int) $media->event_id, (string) $media->public_id, $source?->whatsapp_inbox_id ? (int) $source->whatsapp_inbox_id : null, durationMs: $durationMs);
            }
        } catch (Throwable $e) {
            $code = str_contains($e->getMessage(), 'unknown_color_profile') ? 'unknown_color_profile' : 'processing_failed';
            $quarantine = $code === 'unknown_color_profile';

            $audit->record('processing', 'failed', 'error', [
                'error_code' => $code,
                'quarantined' => $quarantine,
                'source_kind' => $source?->kind ?? 'unknown',
                'detail' => mb_substr($e->getMessage(), 0, 240),
            ], (int) $media->event_id, (string) $media->public_id, $source?->whatsapp_inbox_id ? (int) $source->whatsapp_inbox_id : null, durationMs: (int) round((microtime(true) - $startedAt) * 1000));

            $terminalFailed = false;
            DB::transaction(function () use ($fencing, $source, $code, $quarantine, $e, &$terminalFailed): void {
                $run = DB::table('processing_runs')
                    ->where('media_id', $this->mediaId)
                    ->where('stage', 'process')
                    ->where('generation', $this->generation)
                    ->lockForUpdate()
                    ->first();

                if ($run === null || (int) $run->fencing_token !== $fencing || $run->state === 'succeeded') {
                    return;
                }

                $terminal = $quarantine || (int) $run->attempts >= $this->tries || str_contains($e->getMessage(), 'unsupported_') || str_contains($e->getMessage(), 'invalid_');
                $terminalFailed = $terminal && !$quarantine;
                DB::table('processing_runs')->where('id', $run->id)->update([
                    'state' => $terminal ? 'failed' : 'retrying',
                    'lease_until' => null,
                    'finished_at' => $terminal ? now() : null,
                    'error_code' => $code,
                    'error_detail' => mb_substr($e->getMessage(), 0, 500),
                    'updated_at' => now(),
                ]);

                DB::table('media')->where('id', $this->mediaId)->where('processing_status', '!=', 'ready')->update([
                    'processing_status' => $terminal ? 'failed' : 'retrying',
                    'safety_status' => $quarantine ? 'quarantined' : DB::raw('safety_status'),
                    'error_code' => $code,
                    'updated_at' => now(),
                ]);

                if ($terminal && $source !== null && $source->kind === 'manual' && $source->upload_file_id !== null) {
                    DB::table('upload_files')
                        ->where('id', (int) $source->upload_file_id)
                        ->whereNotIn('state', ['published', 'canceled'])
                        ->update([
                            'state' => 'failed',
                            'error_code' => $code,
                            'error_message' => mb_substr($e->getMessage(), 0, 240),
                            'updated_at' => now(),
                        ]);
                    $batchId = DB::table('upload_files')->where('id', (int) $source->upload_file_id)->value('batch_id');
                    if ($batchId !== null) {
                        \App\Modules\Upload\Services\UploadService::syncBatchState((int) $batchId);
                    }
                } elseif ($terminal && $source !== null && $source->kind === 'whatsapp' && $source->whatsapp_inbox_id !== null) {
                    DB::table('inbox_messages')
                        ->where('id', (int) $source->whatsapp_inbox_id)
                        ->update(['status' => 'failed', 'updated_at' => now()]);
                }
            });

            if ($terminalFailed) {
                try {
                    app(\App\Modules\Presentations\Services\PresentationService::class)
                        ->cancelActiveForMediaStandalone((int) $media->event_id, $this->mediaId, 'media_failed');
                } catch (Throwable) {
                    // Never mask original processing exception
                }
            }

            if (!str_contains($e->getMessage(), 'unsupported_') && !str_contains($e->getMessage(), 'invalid_') && !$quarantine) {
                throw $e;
            }

            return;
        }

        // Optional test failpoint: genuine crash AFTER processing commit, BEFORE publication (E07)
        if (
            $committedProcessing
            && (env('ANIVER_FAILPOINT_POST_PROCESS_COMMIT') === '1' || config('aniver.failpoints.post_process_commit') === true)
            && (app()->environment('testing') || config('aniver.environment') === 'e2e')
        ) {
            throw new RuntimeException('failpoint_post_process_commit');
        }

        // 4. Isolated publication stage: failure here NEVER reverts committed processing_status='ready'
        // (ReconcilerService step 2 publishes stragglers cleanly).
        if ($committedProcessing && $shouldPublish) {
            try {
                $publisher->publishIfEligible($this->mediaId);
            } catch (Throwable $pubErr) {
                $audit->record('publication', 'deferred', 'warning', [
                    'source_kind' => $source?->kind ?? 'unknown',
                    'error' => mb_substr($pubErr->getMessage(), 0, 240),
                ], (int) $media->event_id, (string) $media->public_id, $source?->whatsapp_inbox_id ? (int) $source->whatsapp_inbox_id : null);
            }
        }
    }
}

