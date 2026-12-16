<?php
declare(strict_types=1);

namespace App\Modules\Publication\Services;

use App\Modules\Media\Services\StorageService;
use App\Modules\Processing\Jobs\ProcessMediaJob;
use App\Modules\Publication\Jobs\DispatchOutboxJob;
use Illuminate\Support\Facades\DB;

/**
 * Reconciles expired worker leases, committed-but-unpublished eligible media (E07),
 * stuck outbox dispatches, and expired uncompleted uploads.
 */
class ReconcilerService
{
    public function __construct(
        private readonly PublisherService $publisher,
        private readonly StorageService $storage,
    ) {}

    public function runOnce(): array
    {
        $recoveredRuns = 0;
        $publishedStragglers = 0;
        $dispatchedOutbox = 0;
        $expiredUploads = 0;

        // 1. Reclaim expired processing leases
        $staleRuns = DB::table('processing_runs')
            ->join('media', 'media.id', '=', 'processing_runs.media_id')
            ->where('processing_runs.stage', 'process')
            ->whereIn('processing_runs.state', ['running', 'pending', 'retrying'])
            ->where(function ($q): void {
                $q->where('processing_runs.lease_until', '<=', now())
                    ->orWhere(function ($q2): void {
                        $q2->where('processing_runs.state', 'pending')
                            ->where('processing_runs.updated_at', '<=', now()->subSeconds(30));
                    });
            })
            ->where('processing_runs.attempts', '<', 3)
            ->limit(50)
            ->select(['processing_runs.id', 'processing_runs.media_id', 'processing_runs.generation', 'media.media_type'])
            ->get();

        foreach ($staleRuns as $run) {
            DB::table('processing_runs')->where('id', (int) $run->id)->update([
                'state' => 'retrying',
                'lease_until' => null,
                'updated_at' => now(),
            ]);
            $queue = $run->media_type === 'video' ? 'video' : 'manual-photo';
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

        return [
            'recovered_runs' => $recoveredRuns,
            'published_stragglers' => $publishedStragglers,
            'dispatched_outbox' => $dispatchedOutbox,
            'expired_uploads' => $expiredUploads,
        ];
    }
}
