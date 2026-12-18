<?php
declare(strict_types=1);

namespace App\Modules\Media\Jobs;

use App\Modules\Media\Services\PermanentMediaPurge;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * Triggers idempotent physical purge for a single soft-deleted media record on the reconcile queue.
 * Failures remain safely recoverable by the periodic ReconcilerService sweep.
 */
class PurgeDeletedMediaJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public int $tries = 3;

    public int $timeout = 45;

    /**
     * @var array<int, int>
     */
    public array $backoff = [2, 10, 30];

    public function __construct(
        public readonly int $mediaId,
    ) {}

    public function handle(PermanentMediaPurge $purge): void
    {
        $purge->purgeByMediaId($this->mediaId);
    }
}
