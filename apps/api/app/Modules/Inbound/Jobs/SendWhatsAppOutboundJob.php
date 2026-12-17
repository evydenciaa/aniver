<?php
declare(strict_types=1);

namespace App\Modules\Inbound\Jobs;

use App\Modules\WhatsApp\EvolutionGo\EvolutionGoClient;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Throwable;

/**
 * Sends a single durable WhatsApp reaction or quoted reply intent via Evolution Go 0.7.3.
 * Enforces eligibility re-validation, dry-run guard, per-second rate limiting,
 * and ambiguous-failure classification (never blindly retries 5xx/timeouts).
 */
class SendWhatsAppOutboundJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 4;
    public int $timeout = 30;

    public function __construct(
        public readonly int $intentId,
    ) {}

    public function handle(EvolutionGoClient $client): void
    {
        $claimed = DB::transaction(function () use ($client): ?array {
            $intent = DB::table('reaction_intents')
                ->where('id', $this->intentId)
                ->lockForUpdate()
                ->first();

            if ($intent === null || $intent->state !== 'pending') {
                return null;
            }

            $isAuto = in_array((string) $intent->purpose, ['published_reaction', 'processing_reaction', 'published_reply_text'], true);
            if ($isAuto) {
                $mediaRow = DB::table('media_sources')
                    ->join('media', 'media.source_id', '=', 'media_sources.id')
                    ->join('media_editorial', 'media_editorial.media_id', '=', 'media.id')
                    ->where('media_sources.whatsapp_inbox_id', (int) $intent->inbox_id)
                    ->select(['media.safety_status', 'media_editorial.hidden'])
                    ->first();

                if ($mediaRow !== null && ((bool) $mediaRow->hidden || ($intent->purpose !== 'processing_reaction' && $mediaRow->safety_status !== 'approved'))) {
                    DB::table('reaction_intents')->where('id', (int) $intent->id)->update([
                        'state' => 'cancelled',
                        'lease_until' => null,
                        'last_error' => 'media_ineligible_or_hidden',
                        'updated_at' => now(),
                    ]);

                    return null;
                }

                // Coalesce processing ⏳ so it NEVER arrives after published ❤️
                if ($intent->purpose === 'processing_reaction') {
                    $alreadyPublished = DB::table('reaction_intents')
                        ->where('inbox_id', (int) $intent->inbox_id)
                        ->where('purpose', 'published_reaction')
                        ->exists();
                    if ($alreadyPublished) {
                        DB::table('reaction_intents')->where('id', (int) $intent->id)->update([
                            'state' => 'cancelled',
                            'lease_until' => null,
                            'last_error' => 'coalesced_by_published_reaction',
                            'updated_at' => now(),
                        ]);

                        return null;
                    }
                }
            }

            if (!$client->isLiveOutboundAllowed()) {
                DB::table('reaction_intents')->where('id', (int) $intent->id)->update([
                    'state' => 'dry_run',
                    'lease_until' => null,
                    'updated_at' => now(),
                ]);

                return null;
            }

            $attempts = (int) $intent->attempts + 1;
            DB::table('reaction_intents')->where('id', (int) $intent->id)->update([
                'state' => 'sending',
                'attempts' => $attempts,
                'lease_until' => now()->addSeconds(30),
                'updated_at' => now(),
            ]);

            return [
                'id' => (int) $intent->id,
                'attempts' => $attempts,
                'envelope' => json_decode((string) $intent->payload_json, true),
            ];
        });

        if ($claimed === null) {
            return;
        }

        $envelope = $claimed['envelope'];
        if (!is_array($envelope) || !isset($envelope['path'], $envelope['body'])) {
            DB::table('reaction_intents')->where('id', $claimed['id'])->update([
                'state' => 'failed',
                'lease_until' => null,
                'last_error' => 'malformed_envelope',
                'updated_at' => now(),
            ]);

            return;
        }

        // Respect conservative outbound rate limit (default 1/s) outside DB lock
        $rateKey = 'aniver:evogo:outbound';
        $maxPerSec = max(1, (int) config('aniver.evogo.outbound_rate_per_second', 1));
        if (RateLimiter::tooManyAttempts($rateKey, $maxPerSec)) {
            $delay = max(1, RateLimiter::availableIn($rateKey));
            DB::table('reaction_intents')->where('id', $claimed['id'])->update([
                'state' => 'pending',
                'lease_until' => null,
                'attempts' => max(0, $claimed['attempts'] - 1),
                'updated_at' => now(),
            ]);
            if ($this->job !== null && $this->job->getConnectionName() !== 'sync') {
                $this->release($delay);
            }

            return;
        }
        RateLimiter::hit($rateKey, 1);

        try {
            $result = $client->dispatchEnvelope($envelope);
        } catch (Throwable) {
            DB::table('reaction_intents')->where('id', $claimed['id'])->update([
                'state' => 'failed',
                'lease_until' => null,
                'last_error' => 'invalid_envelope_rejected',
                'updated_at' => now(),
            ]);

            return;
        }

        if ($result['outcome'] === 'sent') {
            DB::table('reaction_intents')->where('id', $claimed['id'])->update([
                'state' => 'sent',
                'sent_at' => now(),
                'lease_until' => null,
                'provider_message_id' => $result['provider_message_id'],
                'last_error' => null,
                'updated_at' => now(),
            ]);

            return;
        }

        if ($result['outcome'] === 'retry_after' && $claimed['attempts'] < $this->tries) {
            $wait = max(2, (int) ($result['retry_after'] ?? 5));
            DB::table('reaction_intents')->where('id', $claimed['id'])->update([
                'state' => 'pending',
                'lease_until' => null,
                'last_error' => $result['error'],
                'updated_at' => now(),
            ]);
            if ($this->job !== null && $this->job->getConnectionName() !== 'sync') {
                $this->release($wait);
            }

            return;
        }

        $finalState = $result['outcome'] === 'unknown' ? 'unknown' : 'failed';
        DB::table('reaction_intents')->where('id', $claimed['id'])->update([
            'state' => $finalState,
            'lease_until' => null,
            'last_error' => $result['error'],
            'updated_at' => now(),
        ]);
    }
}
