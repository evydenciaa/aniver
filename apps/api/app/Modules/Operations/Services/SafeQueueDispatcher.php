<?php
declare(strict_types=1);

namespace App\Modules\Operations\Services;

use Illuminate\Contracts\Bus\Dispatcher;
use RuntimeException;
use Throwable;

/**
 * Post-commit queue dispatcher that isolates transient Redis/broker outages
 * from already-committed PostgreSQL state. Durable DB rows (processing_runs,
 * outbox, reaction_intents) remain intact and are recovered by ReconcilerService.
 */
class SafeQueueDispatcher
{
    public function __construct(
        private readonly AuditLogService $audit,
        private readonly Dispatcher $bus,
    ) {}

    public function dispatch(
        object $job,
        string $queue,
        string $category,
        ?int $eventId = null,
        ?string $mediaPublicId = null,
        ?int $inboxId = null,
        array $context = [],
    ): bool {
        try {
            if ($this->shouldTriggerTestFailpoint($queue, $category)) {
                throw new RuntimeException("failpoint_dispatch_failed:{$queue}");
            }

            if (method_exists($job, 'onQueue')) {
                $job->onQueue($queue);
            }

            $this->bus->dispatch($job);

            return true;
        } catch (Throwable $e) {
            $this->audit->record($category, 'dispatch_deferred', 'warning', array_merge($context, [
                'queue' => $queue,
                'job' => class_basename($job),
                'error' => mb_substr($e->getMessage(), 0, 220),
            ]), $eventId, $mediaPublicId, $inboxId);

            return false;
        }
    }

    private function shouldTriggerTestFailpoint(string $queue, string $category): bool
    {
        if (!app()->environment('testing') && config('aniver.environment') !== 'e2e') {
            return false;
        }

        $fp = (string) config('aniver.failpoints.dispatch_queue', '');
        if ($fp === '') {
            return false;
        }

        $targets = array_map('trim', explode(',', $fp));

        return in_array('*', $targets, true)
            || in_array($queue, $targets, true)
            || in_array($category, $targets, true);
    }
}
