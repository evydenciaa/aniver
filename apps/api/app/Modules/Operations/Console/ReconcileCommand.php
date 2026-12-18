<?php
declare(strict_types=1);

namespace App\Modules\Operations\Console;

use App\Modules\Publication\Services\ReconcilerService;
use Illuminate\Console\Command;

class ReconcileCommand extends Command
{
    protected $signature = 'aniver:reconcile';
    protected $description = 'Recover stale processing leases, unpublished eligible media, pending outbox dispatches, and expired upload quotas.';

    public function handle(ReconcilerService $reconciler): int
    {
        $stats = $reconciler->runOnce();
        $this->info(json_encode($stats));

        return self::SUCCESS;
    }
}
