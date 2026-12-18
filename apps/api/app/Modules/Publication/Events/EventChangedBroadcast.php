<?php
declare(strict_types=1);

namespace App\Modules\Publication\Events;

use Illuminate\Broadcasting\Channel;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;

class EventChangedBroadcast implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets;

    public function __construct(
        public readonly string $eventSlug,
        public readonly string $eventName,
        public readonly array $payload,
    ) {}

    public function broadcastOn(): array
    {
        return [new Channel('event.'.$this->eventSlug)];
    }

    public function broadcastAs(): string
    {
        return $this->eventName;
    }

    public function broadcastWith(): array
    {
        return $this->payload;
    }
}
