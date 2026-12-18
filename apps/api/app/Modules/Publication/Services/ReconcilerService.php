<?php
declare(strict_types=1);

namespace App\Modules\Publication\Services;

use App\Modules\Inbound\Jobs\SendWhatsAppOutboundJob;
use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Processing\Jobs\ProcessMediaJob;
use App\Modules\Publication\Jobs\DispatchOutboxJob;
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
    ) {}

    public function runOnce(): array
    {
        $recoveredRuns = 0;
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

        // 1. Reclaim expired processing leases (and truly orphaned pending runs without duplicating active batch backlogs)
        $queueLengths = [];
        foreach (['manual-photo', 'whatsapp-photo', 'video'] as $qName) {
            try {
                $queueLengths[$qName] = (int) Redis::connection('default')->llen('queues:'.$qName);
            } catch (Throwable) {
                $queueLengths[$qName] = 0;
            }
        }

        $staleRuns = DB::table('processing_runs')
            ->join('media', 'media.id', '=', 'processing_runs.media_id')
            ->leftJoin('media_sources', 'media_sources.id', '=', 'media.source_id')
            ->where('processing_runs.stage', 'process')
            ->whereIn('processing_runs.state', ['running', 'pending', 'retrying'])
            ->where(function ($q): void {
                $q->where('processing_runs.lease_until', '<=', now())
                    ->orWhere(function ($q2): void {
                        $q2->where('processing_runs.state', 'pending')
                            ->where('processing_runs.updated_at', '<=', now()->subMinutes(2));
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
                if ($run->updated_at !== null && \Illuminate\Support\Carbon::parse((string) $run->updated_at)->gt($staleCutoff)) {
                    continue;
                }
            }

            DB::table('processing_runs')->where('id', (int) $run->id)->update([
                'state' => 'retrying',
                'lease_until' => null,
                'updated_at' => now(),
            ]);
            ProcessMediaJob::dispatch((int) $run->media_id, (int) $run->generation)->onQueue($queue);
            $recoveredRuns++;
        }

        // 2. Publish eligible ready+approved+not-hidden media that crashed before publisher dispatch (E07)
        $stragglers = DB::table('media')
            ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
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
            DispatchOutboxJob::dispatch((int) $outboxId)->onQueue('realtime');
            $dispatchedOutbox++;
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
            SendWhatsAppOutboundJob::dispatch((int) $intentId)->onQueue('reaction');
            $dispatchedReactions++;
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
            'recovered_runs' => $recoveredRuns,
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
