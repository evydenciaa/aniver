<?php
declare(strict_types=1);

namespace App\Modules\Publication\Services;

use App\Modules\Inbound\Jobs\SendWhatsAppOutboundJob;
use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\EventCacheService;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Presentations\Services\PresentationService;
use App\Modules\Publication\Jobs\DispatchOutboxJob;
use App\Modules\WhatsApp\EvolutionGo\Contract;
use App\Modules\WhatsApp\EvolutionGo\EvolutionGoClient;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;
use RuntimeException;
use Throwable;

/**
 * Transactional publisher enforcing strict lock order:
 * event_counters -> media -> media_editorial.
 * Guarantees commit-ordered, gap-free change_sequence and immutable published_sequence.
 */
class PublisherService
{
    public function __construct(
        private readonly ProjectionBuilder $projections,
        private readonly EvolutionGoClient $evogo,
        private readonly AuditLogService $audit,
        private readonly EventCacheService $eventCache,
        private readonly SafeQueueDispatcher $dispatcher,
        private readonly PresentationService $presentations,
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

            if ($media === null || $media->deleted_at !== null || $editorial === null) {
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

            // Update manual upload_files state to published if manual source & sync batch state
            $source = DB::table('media_sources')->where('id', (int) $media->source_id)->first();
            if ($source !== null && $source->kind === 'manual' && $source->upload_file_id !== null) {
                DB::table('upload_files')
                    ->where('id', (int) $source->upload_file_id)
                    ->whereNotIn('state', ['canceled'])
                    ->update(['state' => 'published', 'updated_at' => now()]);
                $batchId = DB::table('upload_files')->where('id', (int) $source->upload_file_id)->value('batch_id');
                if ($batchId !== null) {
                    \App\Modules\Upload\Services\UploadService::syncBatchState((int) $batchId);
                }
            }

            // Enqueue WhatsApp emoji reaction / optional auto-reply ONLY on first publication of whatsapp source (never manual!)
            $outboundIntentIds = [];
            if ($isFirstPublish && $source !== null && $source->kind === 'whatsapp' && $source->whatsapp_inbox_id !== null) {
                $inbox = DB::table('inbox_messages')->where('id', (int) $source->whatsapp_inbox_id)->first();
                $eventModel = Event::query()->find($eventId);
                $waSettings = $eventModel ? $eventModel->whatsappSettings() : [
                    'reaction_enabled' => (bool) config('aniver.evogo.reaction_enabled', true),
                    'reaction_emoji' => (string) config('aniver.evogo.reaction_emoji', '📸'),
                    'auto_reply_text_enabled' => (bool) config('aniver.evogo.auto_reply_text_enabled', false),
                    'auto_reply_text_template' => (string) config('aniver.evogo.auto_reply_text_template', '📸 Publicado ao vivo na galeria e no telão! ✨🎉'),
                ];

                // Cancel any pending processing ⏳ reaction so it never arrives after published ❤️
                DB::table('reaction_intents')
                    ->where('inbox_id', (int) $source->whatsapp_inbox_id)
                    ->where('purpose', 'processing_reaction')
                    ->where('state', 'pending')
                    ->update(['state' => 'cancelled', 'last_error' => 'coalesced_by_published_reaction', 'updated_at' => now()]);

                if ($inbox !== null) {
                    $instance = (string) config('aniver.evogo.instance_id', '');
                    $group = (string) config('aniver.evogo.allowed_group_jid', '');
                    $allowFromMe = (bool) config('aniver.evogo.allow_from_me', false);
                    $key = [
                        'instanceId' => (string) $inbox->instance_id,
                        'groupJid' => (string) $inbox->group_id,
                        'messageId' => (string) $inbox->message_id,
                        'participant' => (string) $inbox->participant,
                        'senderAlt' => (string) ($inbox->sender_alt ?? ''),
                        'fromMe' => (bool) ($inbox->from_me ?? false),
                    ];
                    $initialState = $this->evogo->isLiveOutboundAllowed() ? 'pending' : 'dry_run';

                    if (!empty($waSettings['reaction_enabled'])) {
                        $emoji = (string) ($waSettings['reaction_emoji'] ?? '📸');
                        try {
                            $envelope = Contract::reaction($key, $instance, $group, $emoji, $allowFromMe);
                            $inserted = DB::table('reaction_intents')->insertOrIgnore([
                                'event_id' => $eventId,
                                'inbox_id' => (int) $inbox->id,
                                'purpose' => 'published_reaction',
                                'kind' => 'reaction',
                                'emoji' => $emoji,
                                'preview_text' => "Reação automática {$emoji}",
                                'payload_json' => json_encode($envelope, JSON_UNESCAPED_UNICODE),
                                'state' => $initialState,
                                'attempts' => 0,
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);
                            if ($inserted > 0 && $initialState === 'pending') {
                                $id = DB::table('reaction_intents')
                                    ->where('inbox_id', (int) $inbox->id)
                                    ->where('purpose', 'published_reaction')
                                    ->value('id');
                                if ($id !== null) {
                                    $outboundIntentIds[] = (int) $id;
                                }
                            }
                        } catch (InvalidArgumentException) {
                            // Do not block publication if Evolution Go allowlist is not configured yet
                        }
                    }

                    if (!empty($waSettings['auto_reply_text_enabled'])) {
                        $tpl = trim((string) ($waSettings['auto_reply_text_template'] ?? ''));
                        if ($tpl !== '') {
                            try {
                                $reservedReplyId = Contract::generateOutboundMessageId();
                                $replyEnvelope = Contract::replyText($key, $instance, $group, $tpl, $allowFromMe, $reservedReplyId);
                                $insertedReply = DB::table('reaction_intents')->insertOrIgnore([
                                    'event_id' => $eventId,
                                    'inbox_id' => (int) $inbox->id,
                                    'purpose' => 'published_reply_text',
                                    'kind' => 'reply_text',
                                    'emoji' => null,
                                    'preview_text' => mb_substr($tpl, 0, 300),
                                    'payload_json' => json_encode($replyEnvelope, JSON_UNESCAPED_UNICODE),
                                    'provider_message_id' => $reservedReplyId,
                                    'state' => $initialState,
                                    'attempts' => 0,
                                    'created_at' => now(),
                                    'updated_at' => now(),
                                ]);
                                if ($insertedReply > 0 && $initialState === 'pending') {
                                    $rid = DB::table('reaction_intents')
                                        ->where('inbox_id', (int) $inbox->id)
                                        ->where('purpose', 'published_reply_text')
                                        ->value('id');
                                    if ($rid !== null) {
                                        $outboundIntentIds[] = (int) $rid;
                                    }
                                }
                            } catch (InvalidArgumentException) {
                                // Never fail publication on optional auto-reply config mismatch
                            }
                        }
                    }
                }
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

            // Promote any waiting_media image_caption presentations now that media is ready, approved, and published
            $eventForPres = Event::query()->find($eventId);
            $presTtl = $eventForPres ? $eventForPres->presentationSettings()['default_ttl_minutes'] : 120;
            $activatedPres = $this->presentations->activateWaitingForMediaInTx($eventId, $mediaId, $presTtl);

            $e2eMs = $media->created_at
                ? max(0, (int) round(Carbon::parse((string) $media->created_at)->diffInMilliseconds(now())))
                : null;

            return [
                'event_id' => $eventId,
                'media_id' => $mediaId,
                'public_id' => (string) $media->public_id,
                'media_type' => (string) $media->media_type,
                'source_kind' => $source?->kind ?? 'unknown',
                'inbox_id' => $source?->whatsapp_inbox_id ? (int) $source->whatsapp_inbox_id : null,
                'is_first_publish' => $isFirstPublish,
                'published_sequence' => $pubSeq,
                'change_sequence' => $changeSeq,
                'public_version' => $publicVersion,
                'outbox_id' => $outboxId,
                'presentation_outbox_id' => $activatedPres['outbox_id'] ?? null,
                'outbound_intent_ids' => $outboundIntentIds,
                'e2e_ms' => $e2eMs,
                'projection' => $projection,
            ];
        }, 5);

        if ($result !== null) {
            try {
                $this->eventCache->invalidate((int) $result['event_id']);
            } catch (Throwable $cacheErr) {
                $this->audit->record('publication', 'cache_invalidate_deferred', 'warning', [
                    'error' => mb_substr($cacheErr->getMessage(), 0, 200),
                ], $result['event_id'], $result['public_id'], $result['inbox_id']);
            }

            if (!empty($result['presentation_outbox_id'])) {
                $this->presentations->afterPresentationCommit((int) $result['event_id'], null, (int) $result['presentation_outbox_id']);
            }

            $this->audit->record('publication', 'published', 'info', [
                'media_type' => $result['media_type'],
                'source_kind' => $result['source_kind'],
                'is_first_publish' => $result['is_first_publish'],
                'published_sequence' => $result['published_sequence'],
                'change_sequence' => $result['change_sequence'],
                'outbound_intents_queued' => count($result['outbound_intent_ids'] ?? []),
            ], $result['event_id'], $result['public_id'], $result['inbox_id'], durationMs: $result['e2e_ms']);

            $this->dispatcher->dispatch(
                new DispatchOutboxJob((int) $result['outbox_id']),
                'realtime',
                'realtime',
                $result['event_id'],
                $result['public_id'],
                $result['inbox_id'],
            );

            foreach ($result['outbound_intent_ids'] ?? [] as $intentId) {
                $this->dispatcher->dispatch(
                    new SendWhatsAppOutboundJob((int) $intentId),
                    'reaction',
                    'whatsapp_outbound',
                    $result['event_id'],
                    $result['public_id'],
                    $result['inbox_id'],
                );
            }
        }

        return $result;
    }
}

