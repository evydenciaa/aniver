<?php
declare(strict_types=1);

namespace App\Modules\Publication\Services;

use App\Modules\Media\Services\ProjectionBuilder;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Transactional publisher enforcing strict lock order:
 * event_counters -> media -> media_editorial.
 * Guarantees commit-ordered, gap-free change_sequence and immutable published_sequence.
 */
class PublisherService
{
    public function __construct(
        private readonly ProjectionBuilder $projections,
    ) {}

    /**
     * Publish an eligible ready+approved media item (or update its public version if already published).
     * Does NOT hold locks during external I/O or FFmpeg/libvips work.
     */
    public function publishIfEligible(int $mediaId): ?array
    {
        $mediaMeta = DB::table('media')->where('id', $mediaId)->select(['id', 'event_id'])->first();
        if ($mediaMeta === null) {
            return null;
        }

        $result = DB::transaction(function () use ($mediaId, $mediaMeta): ?array {
            $eventId = (int) $mediaMeta->event_id;

            // Strict lock ordering: event_counters -> media -> media_editorial
            $counter = DB::table('event_counters')
                ->where('event_id', $eventId)
                ->lockForUpdate()
                ->first();

            if ($counter === null) {
                throw new RuntimeException('missing_event_counters');
            }

            $media = DB::table('media')->where('id', $mediaId)->lockForUpdate()->first();
            $editorial = DB::table('media_editorial')->where('media_id', $mediaId)->lockForUpdate()->first();

            if ($media === null || $editorial === null) {
                return null;
            }

            if ($media->processing_status !== 'ready' || $media->safety_status !== 'approved' || $editorial->hidden) {
                return null;
            }

            $confirmedVariants = DB::table('media_variants')
                ->where('media_id', $mediaId)
                ->where('generation', (int) $media->active_generation)
                ->where('confirmed', true)
                ->count();

            if ($confirmedVariants === 0) {
                return null;
            }

            $isFirstPublish = $media->first_published_at === null;
            $pubSeq = $media->published_sequence !== null
                ? (int) $media->published_sequence
                : ((int) $counter->last_published_seq + 1);
            $changeSeq = (int) $counter->last_change_seq + 1;
            $publicVersion = (int) $media->public_version + 1;

            DB::table('event_counters')->where('event_id', $eventId)->update([
                'last_published_seq' => $isFirstPublish ? $pubSeq : (int) $counter->last_published_seq,
                'last_change_seq' => $changeSeq,
                'updated_at' => now(),
            ]);

            DB::table('media')->where('id', $mediaId)->update([
                'first_published_at' => $media->first_published_at ?? now(),
                'published_sequence' => $pubSeq,
                'public_version' => $publicVersion,
                'updated_at' => now(),
            ]);

            // Update manual upload_files state to published if manual source
            $source = DB::table('media_sources')->where('id', (int) $media->source_id)->first();
            if ($source !== null && $source->kind === 'manual' && $source->upload_file_id !== null) {
                DB::table('upload_files')
                    ->where('id', (int) $source->upload_file_id)
                    ->whereNotIn('state', ['canceled'])
                    ->update(['state' => 'published', 'updated_at' => now()]);
            }

            // Enqueue WhatsApp reaction intent ONLY for first publication of whatsapp source (never manual!)
            if ($isFirstPublish && $source !== null && $source->kind === 'whatsapp' && $source->whatsapp_inbox_id !== null) {
                DB::table('reaction_intents')->insertOrIgnore([
                    'inbox_id' => (int) $source->whatsapp_inbox_id,
                    'purpose' => 'published_reaction',
                    'payload_json' => json_encode(['emoji' => (string) config('aniver.evogo.reaction_emoji', '❤️')], JSON_UNESCAPED_UNICODE),
                    'state' => config('aniver.evogo.reaction_enabled') && !config('aniver.evogo.dry_run') ? 'pending' : 'dry_run',
                    'attempts' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            $projection = $this->projections->buildForMediaId($mediaId);

            DB::table('media_change_log')->insert([
                'event_id' => $eventId,
                'change_sequence' => $changeSeq,
                'media_id' => $mediaId,
                'public_id' => (string) $media->public_id,
                'public_version' => $publicVersion,
                'operation' => 'upsert',
                'projection_json' => json_encode($projection, JSON_UNESCAPED_UNICODE),
                'created_at' => now(),
            ]);

            $outboxId = DB::table('outbox')->insertGetId([
                'event_id' => $eventId,
                'kind' => 'media.changed',
                'dedupe_key' => "media.changed:{$eventId}:{$changeSeq}",
                'payload' => json_encode([
                    'change_sequence' => $changeSeq,
                    'operation' => 'upsert',
                    'public_id' => (string) $media->public_id,
                    'public_version' => $publicVersion,
                    'media' => $projection,
                ], JSON_UNESCAPED_UNICODE),
                'state' => 'pending',
                'available_at' => now(),
                'created_at' => now(),
            ]);

            return [
                'event_id' => $eventId,
                'media_id' => $mediaId,
                'public_id' => (string) $media->public_id,
                'published_sequence' => $pubSeq,
                'change_sequence' => $changeSeq,
                'public_version' => $publicVersion,
                'outbox_id' => $outboxId,
                'projection' => $projection,
            ];
        }, 5);

        if ($result !== null) {
            \App\Modules\Publication\Jobs\DispatchOutboxJob::dispatch($result['outbox_id'])->onQueue('realtime');
        }

        return $result;
    }
}
