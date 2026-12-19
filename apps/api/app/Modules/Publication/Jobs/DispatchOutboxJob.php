<?php
declare(strict_types=1);

namespace App\Modules\Publication\Jobs;

use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Publication\Events\EventChangedBroadcast;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Throwable;

class DispatchOutboxJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 5;
    public int $timeout = 30;

    public function __construct(
        public readonly int $outboxId,
    ) {}

    public function handle(AuditLogService $audit): void
    {
        $startedAt = microtime(true);
        $row = DB::transaction(function () {
            $item = DB::table('outbox')
                ->where('id', $this->outboxId)
                ->whereIn('state', ['pending', 'processing'])
                ->where(function ($q): void {
                    $q->whereNull('lease_until')->orWhere('lease_until', '<=', now());
                })
                ->lockForUpdate()
                ->first();

            if ($item === null) {
                return null;
            }

            $nextAttempts = (int) $item->attempts + 1;
            DB::table('outbox')->where('id', $item->id)->update([
                'state' => 'processing',
                'attempts' => $nextAttempts,
                'lease_until' => now()->addSeconds(30),
            ]);

            $item->claimed_attempts = $nextAttempts;

            return $item;
        });

        if ($row === null) {
            return;
        }

        $claimedAttempts = (int) $row->claimed_attempts;
        $queueWaitMs = $row->created_at
            ? max(0, (int) round(Carbon::parse((string) $row->created_at)->diffInMilliseconds(now())))
            : null;

        try {
            $event = Event::query()->find((int) $row->event_id);
            $payload = json_decode((string) $row->payload, true) ?: [];

            if ($event !== null && in_array($row->kind, ['media.changed', 'wall.settings', 'wall.command', 'wall.presentations'], true)) {
                event(new EventChangedBroadcast($event->slug, (string) $row->kind, $payload));
            }

            $updated = DB::table('outbox')
                ->where('id', $row->id)
                ->where('state', 'processing')
                ->where('attempts', $claimedAttempts)
                ->update([
                    'state' => 'sent',
                    'sent_at' => now(),
                    'lease_until' => null,
                    'last_error' => null,
                ]);

            if ($updated === 1) {
                $audit->record('realtime', 'dispatched', 'info', [
                    'kind' => (string) $row->kind,
                    'operation' => $payload['operation'] ?? null,
                    'change_sequence' => $payload['change_sequence'] ?? null,
                    'queue_wait_ms' => $queueWaitMs,
                    'attempts' => $claimedAttempts,
                ], (int) $row->event_id, is_string($payload['public_id'] ?? null) ? $payload['public_id'] : null, durationMs: (int) round((microtime(true) - $startedAt) * 1000));
            }
        } catch (Throwable $e) {
            DB::table('outbox')
                ->where('id', $row->id)
                ->where('state', 'processing')
                ->where('attempts', $claimedAttempts)
                ->update([
                    'state' => $claimedAttempts >= 10 ? 'failed' : 'pending',
                    'lease_until' => null,
                    'available_at' => now()->addSeconds(min(60, $claimedAttempts * 5)),
                    'last_error' => mb_substr($e->getMessage(), 0, 500),
                ]);
            $audit->record('realtime', 'dispatch_failed', 'error', [
                'kind' => (string) $row->kind,
                'attempts' => $claimedAttempts,
                'queue_wait_ms' => $queueWaitMs,
                'error' => mb_substr($e->getMessage(), 0, 220),
            ], (int) $row->event_id, durationMs: (int) round((microtime(true) - $startedAt) * 1000));
            throw $e;
        }
    }
}
