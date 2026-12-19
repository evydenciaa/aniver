<?php
declare(strict_types=1);

namespace App\Modules\Publication\Services;

use App\Modules\Inbound\Jobs\DownloadWhatsAppMediaJob;
use App\Modules\Inbound\Jobs\SendWhatsAppOutboundJob;
use App\Modules\Media\Services\StorageService;
use App\Modules\Media\Services\PermanentMediaPurge;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Presentations\Services\PresentationService;
use App\Modules\Processing\Jobs\ProcessMediaJob;
use App\Modules\Publication\Jobs\DispatchOutboxJob;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Reconciles expired worker leases, committed-but-unpublished eligible media (E07),
 * stuck outbox dispatches, expired uncompleted uploads, and audit log retention.
 */
class ReconcilerService
{
    public function __construct(
        private readonly PublisherService $publisher,
        private readonly StorageService $storage,
        private readonly AuditLogService $audit,
        private readonly SafeQueueDispatcher $dispatcher,
        private readonly PresentationService $presentations,
    ) {}

    public function runOnce(): array
    {
        $purgedMedia = app(PermanentMediaPurge::class)->run();
        $expiredPresentations = $this->presentations->expireStalePresentations();
        $recoveredRuns = 0;
        $recoveredDownloads = 0;
        $recoveredOrphans = 0;
        $publishedStragglers = 0;
        $dispatchedOutbox = 0;
        $expiredUploads = 0;
        $dispatchedReactions = 0;
        $ambiguousReactions = 0;

        try {
            Cache::put('aniver:scheduler:last_reconcile_at', now()->toIso8601String(), 3600);
        } catch (Throwable) {
            // Do not fail reconcile if cache store is transiently unavailable
        }

        // 1. Reclaim expired download & processing leases and orphaned pending runs
        $pendingGraceSeconds = max(0, (int) config('aniver.reconciler.pending_grace_seconds', 30));
        $queueLengths = [];
        foreach (['inbound', 'manual-photo', 'whatsapp-photo', 'video'] as $qName) {
            try {
                $queueLengths[$qName] = (int) Redis::connection('default')->llen('queues:'.$qName);
            } catch (Throwable) {
                $queueLengths[$qName] = 0;
            }
        }

        // 1a. Recover stuck/orphaned WhatsApp download runs (stage = 'download')
        $staleDownloads = DB::table('processing_runs')
            ->join('media', 'media.id', '=', 'processing_runs.media_id')
            ->whereNull('media.deleted_at')
            ->join('media_sources', 'media_sources.id', '=', 'media.source_id')
            ->join('inbox_messages', 'inbox_messages.id', '=', 'media_sources.whatsapp_inbox_id')
            ->where('processing_runs.stage', 'download')
            ->whereIn('processing_runs.state', ['running', 'pending', 'retrying'])
            ->where(function ($q) use ($pendingGraceSeconds): void {
                $q->where(function ($qLease): void {
                    $qLease->whereNotNull('processing_runs.lease_until')
                        ->where('processing_runs.lease_until', '<=', now());
                })->orWhere(function ($qPend) use ($pendingGraceSeconds): void {
                    $qPend->whereIn('processing_runs.state', ['pending', 'retrying'])
                        ->whereNull('processing_runs.lease_until')
                        ->where('processing_runs.updated_at', '<=', now()->subSeconds($pendingGraceSeconds));
                });
            })
            ->where('processing_runs.attempts', '<', 4)
            ->limit(50)
            ->select([
                'processing_runs.id',
                'processing_runs.media_id',
                'processing_runs.state',
                'processing_runs.updated_at',
                'media.event_id',
                'media.public_id',
                'inbox_messages.id as inbox_id',
                'inbox_messages.media_ref_encrypted',
                'inbox_messages.media_ref_expires_at',
            ])
            ->get();

        foreach ($staleDownloads as $dl) {
            // Respect active inbound queue backlog (< 15 min) for freshly pending runs
            if ($dl->state === 'pending' && ($queueLengths['inbound'] ?? 0) > 0) {
                if ($dl->updated_at !== null && Carbon::parse((string) $dl->updated_at)->gt(now()->subMinutes(15))) {
                    continue;
                }
            }

            $refExpired = empty($dl->media_ref_encrypted)
                || ($dl->media_ref_expires_at !== null && Carbon::parse((string) $dl->media_ref_expires_at)->lte(now()));

            if ($refExpired) {
                DB::transaction(function () use ($dl): void {
                    DB::table('processing_runs')->where('id', (int) $dl->id)->update([
                        'state' => 'failed',
                        'lease_until' => null,
                        'finished_at' => now(),
                        'error_code' => 'media_ref_expired',
                        'error_detail' => 'Encrypted WhatsApp media reference expired before download completed.',
                        'updated_at' => now(),
                    ]);
                    DB::table('media')->where('id', (int) $dl->media_id)->where('processing_status', '!=', 'ready')->update([
                        'processing_status' => 'failed',
                        'error_code' => 'media_ref_expired',
                        'updated_at' => now(),
                    ]);
                    DB::table('inbox_messages')->where('id', (int) $dl->inbox_id)->update([
                        'status' => 'failed',
                        'media_ref_encrypted' => null,
                        'error_code' => 'media_ref_expired',
                        'updated_at' => now(),
                    ]);
                });
                continue;
            }

            if ($dl->state === 'running') {
                DB::table('processing_runs')->where('id', (int) $dl->id)->update([
                    'state' => 'retrying',
                    'lease_until' => null,
                    'updated_at' => now(),
                ]);
            }
            if ($this->dispatcher->dispatch(
                new DownloadWhatsAppMediaJob((int) $dl->inbox_id, (int) $dl->media_id),
                'inbound',
                'reconciler',
                (int) $dl->event_id,
                (string) $dl->public_id,
                (int) $dl->inbox_id,
            )) {
                $recoveredDownloads++;
                $recoveredRuns++;
            }
        }

        // 1b. Safety net: repair orphaned media stuck in `queued` with no `processing_runs(stage='process')` row
        $orphanedQueued = DB::table('media')
            ->leftJoin('media_sources', 'media_sources.id', '=', 'media.source_id')
            ->whereNull('media.deleted_at')
            ->where('media.processing_status', 'queued')
            ->where('media.updated_at', '<=', now()->subSeconds($pendingGraceSeconds))
            ->whereNotExists(function ($sub): void {
                $sub->select(DB::raw(1))
                    ->from('processing_runs')
                    ->whereColumn('processing_runs.media_id', 'media.id')
                    ->where('processing_runs.stage', 'process')
                    ->whereColumn('processing_runs.generation', 'media.active_generation');
            })
            ->limit(50)
            ->select([
                'media.id',
                'media.event_id',
                'media.public_id',
                'media.media_type',
                'media.active_generation',
                'media_sources.kind as source_kind',
            ])
            ->get();

        foreach ($orphanedQueued as $orphan) {
            $gen = max(1, (int) $orphan->active_generation);
            DB::table('processing_runs')->insertOrIgnore([
                'media_id' => (int) $orphan->id,
                'stage' => 'process',
                'generation' => $gen,
                'state' => 'pending',
                'attempts' => 0,
                'fencing_token' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $queue = $orphan->media_type === 'video'
                ? 'video'
                : (($orphan->source_kind ?? '') === 'whatsapp' ? 'whatsapp-photo' : 'manual-photo');
            if ($this->dispatcher->dispatch(
                new ProcessMediaJob((int) $orphan->id, $gen),
                $queue,
                'reconciler',
                (int) $orphan->event_id,
                (string) $orphan->public_id,
            )) {
                $recoveredOrphans++;
                $recoveredRuns++;
            }
        }

        // 1c. Reclaim expired processing leases and stuck pending process runs
        $staleRuns = DB::table('processing_runs')
            ->join('media', 'media.id', '=', 'processing_runs.media_id')
            ->whereNull('media.deleted_at')
            ->leftJoin('media_sources', 'media_sources.id', '=', 'media.source_id')
            ->where('processing_runs.stage', 'process')
            ->whereIn('processing_runs.state', ['running', 'pending', 'retrying'])
            ->where(function ($q) use ($pendingGraceSeconds): void {
                $q->where(function ($qLease): void {
                    $qLease->whereNotNull('processing_runs.lease_until')
                        ->where('processing_runs.lease_until', '<=', now());
                })->orWhere(function ($q2) use ($pendingGraceSeconds): void {
                    $q2->whereIn('processing_runs.state', ['pending', 'retrying'])
                        ->whereNull('processing_runs.lease_until')
                        ->where('processing_runs.updated_at', '<=', now()->subSeconds($pendingGraceSeconds));
                });
            })
            ->where('processing_runs.attempts', '<', 3)
            ->limit(50)
            ->select([
                'processing_runs.id',
                'processing_runs.media_id',
                'processing_runs.generation',
                'processing_runs.state',
                'processing_runs.updated_at',
                'media.event_id',
                'media.public_id',
                'media.media_type',
                'media_sources.kind as source_kind',
            ])
            ->get();

        foreach ($staleRuns as $run) {
            $queue = $run->media_type === 'video'
                ? 'video'
                : (($run->source_kind ?? '') === 'whatsapp' ? 'whatsapp-photo' : 'manual-photo');

            // Do not re-dispatch a legitimately queued `pending` run while its queue has active backlog (< 15 min old).
            if ($run->state === 'pending' && ($queueLengths[$queue] ?? 0) > 0) {
                $staleCutoff = now()->subMinutes(15);
                if ($run->updated_at !== null && Carbon::parse((string) $run->updated_at)->gt($staleCutoff)) {
                    continue;
                }
            }

            if ($run->state === 'running') {
                DB::table('processing_runs')->where('id', (int) $run->id)->update([
                    'state' => 'retrying',
                    'lease_until' => null,
                    'updated_at' => now(),
                ]);
            }
            if ($this->dispatcher->dispatch(
                new ProcessMediaJob((int) $run->media_id, (int) $run->generation),
                $queue,
                'reconciler',
                (int) $run->event_id,
                (string) $run->public_id,
            )) {
                $recoveredRuns++;
            }
        }

        // 2. Publish eligible ready+approved+not-hidden media that crashed before publisher dispatch (E07)
        $stragglers = DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->whereNull('media.deleted_at')
            ->whereNull('media.first_published_at')
            ->where('media.processing_status', 'ready')
            ->where('media.safety_status', 'approved')
            ->where('media_editorial.hidden', false)
            ->limit(50)
            ->pluck('media.id');

        foreach ($stragglers as $mediaId) {
            if ($this->publisher->publishIfEligible((int) $mediaId) !== null) {
                $publishedStragglers++;
            }
        }

        // 3. Re-dispatch pending or expired-lease outbox rows
        $pendingOutbox = DB::table('outbox')
            ->whereIn('state', ['pending', 'processing'])
            ->where('available_at', '<=', now())
            ->where(function ($q): void {
                $q->whereNull('lease_until')->orWhere('lease_until', '<=', now());
            })
            ->orderBy('id')
            ->limit(100)
            ->pluck('id');

        foreach ($pendingOutbox as $outboxId) {
            if ($this->dispatcher->dispatch(new DispatchOutboxJob((int) $outboxId), 'realtime', 'reconciler')) {
                $dispatchedOutbox++;
            }
        }

        // 4. Expire abandoned upload_files and release reserved quota
        $expired = DB::table('upload_files')
            ->whereIn('state', ['selected', 'uploading'])
            ->where('expires_at', '<=', now())
            ->limit(100)
            ->get(['id', 'event_id', 'declared_bytes']);

        foreach ($expired as $f) {
            DB::transaction(function () use ($f, &$expiredUploads): void {
                $affected = DB::table('upload_files')
                    ->where('id', (int) $f->id)
                    ->whereIn('state', ['selected', 'uploading'])
                    ->update(['state' => 'canceled', 'error_code' => 'expired', 'updated_at' => now()]);
                if ($affected === 1) {
                    $this->storage->releaseQuota((int) $f->event_id, (int) $f->declared_bytes);
                    $expiredUploads++;
                }
            });
        }

        // 5. Re-dispatch stale pending reaction/reply intents; mark expired `sending` leases as `unknown` (never blindly resend!)
        $ambiguousReactions = DB::table('reaction_intents')
            ->where('state', 'sending')
            ->whereNotNull('lease_until')
            ->where('lease_until', '<=', now())
            ->update([
                'state' => 'unknown',
                'lease_until' => null,
                'last_error' => 'worker_lease_expired_ambiguous',
                'updated_at' => now(),
            ]);

        $pendingReactions = DB::table('reaction_intents')
            ->where('state', 'pending')
            ->where('updated_at', '<=', now()->subSeconds(30))
            ->orderBy('id')
            ->limit(50)
            ->pluck('id');

        foreach ($pendingReactions as $intentId) {
            if ($this->dispatcher->dispatch(new SendWhatsAppOutboundJob((int) $intentId), 'reaction', 'reconciler')) {
                $dispatchedReactions++;
            }
        }

        // 6. Keep system_audit_logs bounded (14 days max, cap at 10,000 rows)
        $prunedAudit = 0;
        try {
            $prunedAudit += DB::table('system_audit_logs')
                ->where('created_at', '<', now()->subDays(14))
                ->delete();
            $cutoffId = DB::table('system_audit_logs')
                ->orderByDesc('id')
                ->offset(10000)
                ->limit(1)
                ->value('id');
            if ($cutoffId !== null) {
                $prunedAudit += DB::table('system_audit_logs')->where('id', '<=', (int) $cutoffId)->delete();
            }
        } catch (Throwable) {
            // Safe if migration hasn't run yet
        }

        $stats = [
            'purged_media' => $purgedMedia,
            'expired_presentations' => $expiredPresentations,
            'recovered_runs' => $recoveredRuns,
            'recovered_downloads' => $recoveredDownloads,
            'recovered_orphans' => $recoveredOrphans,
            'published_stragglers' => $publishedStragglers,
            'dispatched_outbox' => $dispatchedOutbox,
            'expired_uploads' => $expiredUploads,
            'dispatched_reactions' => $dispatchedReactions,
            'ambiguous_reactions' => $ambiguousReactions,
            'pruned_audit_logs' => $prunedAudit,
        ];

        if (($recoveredRuns + $publishedStragglers + $dispatchedOutbox + $expiredUploads + $dispatchedReactions + $ambiguousReactions) > 0) {
            $this->audit->record('reconciler', 'recovered', $ambiguousReactions > 0 ? 'warning' : 'info', $stats);
        }

        return $stats;
    }
}

