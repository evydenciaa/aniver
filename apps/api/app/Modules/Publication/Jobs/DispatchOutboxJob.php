<?php
declare(strict_types=1);

namespace App\Modules\Publication\Jobs;

use App\Modules\Operations\Models\Event;
use App\Modules\Publication\Events\EventChangedBroadcast;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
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

    public function handle(): void
    {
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

            DB::table('outbox')->where('id', $item->id)->update([
                'state' => 'processing',
                'attempts' => (int) $item->attempts + 1,
                'lease_until' => now()->addSeconds(30),
            ]);

            return $item;
        });

        if ($row === null) {
            return;
        }

        try {
            $event = Event::query()->find((int) $row->event_id);
            $payload = json_decode((string) $row->payload, true) ?: [];

            if ($event !== null && in_array($row->kind, ['media.changed', 'wall.settings', 'wall.command'], true)) {
                event(new EventChangedBroadcast($event->slug, (string) $row->kind, $payload));
            }

            DB::table('outbox')->where('id', $row->id)->update([
                'state' => 'sent',
                'sent_at' => now(),
                'lease_until' => null,
                'last_error' => null,
            ]);
        } catch (Throwable $e) {
            $attempts = (int) $row->attempts + 1;
            DB::table('outbox')->where('id', $row->id)->update([
                'state' => $attempts >= 10 ? 'failed' : 'pending',
                'lease_until' => null,
                'available_at' => now()->addSeconds(min(60, $attempts * 5)),
                'last_error' => mb_substr($e->getMessage(), 0, 500),
            ]);
            throw $e;
        }
    }
}
