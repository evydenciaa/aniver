<?php
declare(strict_types=1);

namespace App\Modules\Inbound\Http\Controllers;

use App\Modules\Inbound\Jobs\DownloadWhatsAppMediaJob;
use App\Modules\Inbound\Jobs\SendWhatsAppOutboundJob;
use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\EventCacheService;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Presentations\Services\PresentationService;
use App\Modules\Processing\Jobs\ProcessMediaJob;
use App\Modules\WhatsApp\EvolutionGo\Contract;
use App\Modules\WhatsApp\EvolutionGo\EvolutionGoClient;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use InvalidArgumentException;
use Throwable;

/**
 * Authenticated Evolution Go webhook receiver.
 * Persists inbox_messages (+ bounded inline spool if applicable) durably BEFORE 200 ACK.
 * Supports 5-layer loop-proof IsFromMe media ingestion when EVOGO_ALLOW_FROM_ME=true,
 * enqueues immediate reception reaction (🕒), and emits sanitized forensic audit logs.
 */
class EvolutionWebhookController
{
    public function __construct(
        private readonly StorageService $storage,
        private readonly EvolutionGoClient $evogo,
        private readonly AuditLogService $audit,
        private readonly SafeQueueDispatcher $dispatcher,
        private readonly PresentationService $presentations,
        private readonly EventCacheService $eventCache,
    ) {}

    public function handle(Request $request): JsonResponse
    {
        $startedAt = microtime(true);
        $payloadBytes = strlen((string) $request->getContent());

        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'unavailable'], 503);
        }

        if (!config('aniver.evogo.enabled')) {
            $this->audit->record('webhook', 'disabled', 'warning', ['payload_bytes' => $payloadBytes], $event->id);

            return response()->json(['error' => 'disabled'], 403);
        }

        $payload = $request->all();
        if (!is_array($payload)) {
            $this->audit->record('webhook', 'invalid_payload', 'warning', ['payload_bytes' => $payloadBytes], $event->id);

            return response()->json(['error' => 'invalid_payload'], 400);
        }

        // Authenticate transport (constant-time compare on webhook secret header or instance token)
        $webhookSecret = (string) config('aniver.evogo.webhook_secret', '');
        $instanceToken = (string) config('aniver.evogo.instance_token', '');
        $providedHeader = (string) $request->header('X-Webhook-Secret', $request->header('apikey', ''));
        $providedBodyToken = is_string($payload['instanceToken'] ?? null) ? $payload['instanceToken'] : '';

        $authed = false;
        $authVia = 'none';
        if ($webhookSecret !== '' && $providedHeader !== '' && hash_equals($webhookSecret, $providedHeader)) {
            $authed = true;
            $authVia = 'header_secret';
        }
        if (!$authed && $instanceToken !== '' && $providedBodyToken !== '' && hash_equals($instanceToken, $providedBodyToken)) {
            $authed = true;
            $authVia = 'instance_token';
        }
        if (!$authed) {
            $this->audit->record('webhook', 'auth_failed', 'warning', [
                'payload_bytes' => $payloadBytes,
                'has_header' => $providedHeader !== '',
                'has_body_token' => $providedBodyToken !== '',
                'event_type' => is_string($payload['event'] ?? null) ? mb_substr($payload['event'], 0, 40) : null,
            ], $event->id);

            return response()->json(['error' => 'unauthorized'], 401);
        }

        // Strip secret token from payload immediately before any further processing
        unset($payload['instanceToken']);

        $allowedInstance = (string) config('aniver.evogo.instance_id', '');
        $allowedGroup = (string) config('aniver.evogo.allowed_group_jid', '');
        $allowFromMe = (bool) config('aniver.evogo.allow_from_me', false);

        $presSettings = $event->presentationSettings();
        $presWaEnabled = (bool) $presSettings['whatsapp_enabled'];
        $authorizedPhones = $presSettings['authorized_phone'] !== '' ? [$presSettings['authorized_phone']] : [];
        $authorizedLids = $presSettings['authorized_lids'];

        // Lazy cached LID resolution on cache miss ONLY when V19 WhatsApp presentations are enabled and live
        if ($presWaEnabled && $authorizedPhones !== []) {
            $cachedLids = $this->eventCache->getCachedAuthorizedLids((int) $event->id, $presSettings['authorized_phone']);
            if ($cachedLids !== null) {
                $authorizedLids = array_values(array_unique(array_merge($authorizedLids, $cachedLids)));
            } elseif ($this->evogo->isLiveOutboundAllowed()) {
                $resolved = $this->evogo->resolveAuthorizedLidsForPhone($presSettings['authorized_phone']);
                if ($resolved['ok']) {
                    $authorizedLids = array_values(array_unique(array_merge($authorizedLids, $resolved['lids'])));
                    $this->eventCache->setCachedAuthorizedLids((int) $event->id, $presSettings['authorized_phone'], $authorizedLids, 900);
                }
            }
        }

        try {
            $normalized = Contract::normalize(
                $payload,
                $allowedInstance,
                $allowedGroup,
                $allowFromMe,
                $presWaEnabled,
                $authorizedPhones,
                $authorizedLids,
            );
        } catch (InvalidArgumentException $e) {
            $this->audit->record('webhook', 'misconfigured_allowlist', 'error', [
                'error' => $e->getMessage(),
            ], $event->id);

            return response()->json(['error' => 'misconfigured_allowlist'], 503);
        }

        $shapeSummary = $this->summarizeShape($payload);

        if ($normalized['decision'] === 'ignore') {
            $this->audit->record('webhook', 'ignored', 'info', array_merge($shapeSummary, [
                'reason' => $normalized['reason'] ?? 'unknown',
                'allow_from_me' => $allowFromMe,
                'payload_bytes' => $payloadBytes,
            ]), $event->id, durationMs: (int) round((microtime(true) - $startedAt) * 1000));

            return response()->json(['ok' => true, 'decision' => 'ignored'], 200);
        }

        $key = $normalized['key'];

        // Layer 2 anti-loop: if IsFromMe=true, reject any echo matching a pre-reserved or provider outbound message ID
        if (($key['fromMe'] ?? false) === true) {
            $isOutboundEcho = DB::table('reaction_intents')
                ->where(function ($q) use ($key): void {
                    $q->where('provider_message_id', $key['messageId'])
                        ->orWhereRaw("payload_json->'body'->>'id' = ?", [$key['messageId']]);
                })
                ->exists();
            if ($isOutboundEcho) {
                $this->audit->record('webhook', 'ignored', 'info', array_merge($shapeSummary, [
                    'reason' => 'self_outbound_echo',
                    'from_me' => true,
                    'payload_bytes' => $payloadBytes,
                ]), $event->id, durationMs: (int) round((microtime(true) - $startedAt) * 1000));

                return response()->json(['ok' => true, 'decision' => 'ignored'], 200);
            }
        }

        // Guest text messages remain strictly private for admin/operator; ONLY authorized own-account text (when flag ON) creates a wall presentation.
        if ($normalized['decision'] === 'text') {
            $inserted = DB::table('inbox_messages')->insertOrIgnore([
                'event_id' => $event->id,
                'provider' => 'evolution_go',
                'instance_id' => $key['instanceId'],
                'group_id' => $key['groupJid'],
                'message_id' => $key['messageId'],
                'participant' => $key['participant'],
                'sender_alt' => $key['senderAlt'] ?: null,
                'from_me' => (bool) ($key['fromMe'] ?? false),
                'sender_name' => $normalized['senderName'] ?? null,
                'provider_sent_at' => $normalized['providerSentAt'] ?? null,
                'kind' => 'text',
                'text_body' => $normalized['text'],
                'quoted_message_id' => $normalized['quotedId'],
                'received_at' => now(),
                'status' => 'processed',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $inboxId = (int) (DB::table('inbox_messages')
                ->where('provider', 'evolution_go')
                ->where('instance_id', $key['instanceId'])
                ->where('group_id', $key['groupJid'])
                ->where('message_id', $key['messageId'])
                ->value('id') ?? 0);

            $presCreated = false;
            $presError = null;
            if (!empty($normalized['authorizedForPresentation']) && $inboxId > 0) {
                $presRes = $this->presentations->createFromWhatsAppText(
                    $event,
                    $inboxId,
                    (string) $key['messageId'],
                    (string) ($normalized['text'] ?? ''),
                );
                $presCreated = (bool) ($presRes['created'] ?? false);
                $presError = $presRes['error'] ?? null;
            }

            $this->audit->record('webhook', $inserted > 0 ? 'text_received' : 'deduplicated', 'info', [
                'auth_via' => $authVia,
                'from_me' => (bool) ($key['fromMe'] ?? false),
                'has_quoted' => $normalized['quotedId'] !== null,
                'text_len' => strlen((string) ($normalized['text'] ?? '')),
                'presentation_authorized' => !empty($normalized['authorizedForPresentation']),
                'presentation_created' => $presCreated,
                'presentation_error' => $presError,
                'payload_bytes' => $payloadBytes,
            ], $event->id, inboxId: $inboxId > 0 ? $inboxId : null, durationMs: (int) round((microtime(true) - $startedAt) * 1000));

            return response()->json(['ok' => true], 200);
        }

        // Media message: spool inline_base64 to disk (never DB/Redis!) BEFORE commit + ACK
        $mediaRef = $normalized['mediaRef'];
        $spoolKey = null;
        $encryptedRef = null;
        $mediaRefExpires = null;

        if ($mediaRef['kind'] === 'inline_base64') {
            $b64 = (string) $mediaRef['value'];
            if (str_contains($b64, ',')) {
                $b64 = substr($b64, strpos($b64, ',') + 1);
            }
            $maxInline = (int) config('aniver.evogo.max_inline_base64_bytes', 64 * 1024 * 1024);
            if (strlen($b64) > (int) ceil($maxInline * 1.4)) {
                $this->audit->record('webhook', 'payload_too_large', 'warning', [
                    'media_type' => $normalized['type'],
                    'b64_len' => strlen($b64),
                    'max_inline_bytes' => $maxInline,
                ], $event->id);

                return response()->json(['error' => 'payload_too_large'], 413);
            }
            $decoded = base64_decode($b64, true);
            if ($decoded === false || $decoded === '') {
                $this->audit->record('webhook', 'invalid_media_encoding', 'warning', [
                    'media_type' => $normalized['type'],
                    'payload_bytes' => $payloadBytes,
                ], $event->id);

                return response()->json(['error' => 'invalid_media_encoding'], 422);
            }
            $spoolKey = 'spool/whatsapp/'.strtolower((string) Str::ulid()).'.bin';
            $abs = $this->storage->absolutePath($spoolKey);
            $this->storage->ensureDirFor($abs);
            $tmp = $abs.'.tmp';
            if (file_put_contents($tmp, $decoded, LOCK_EX) === false || !@rename($tmp, $abs)) {
                unset($decoded, $b64);
                @unlink($tmp);
                $this->audit->record('webhook', 'spool_write_failed', 'error', [
                    'media_type' => $normalized['type'],
                ], $event->id);

                return response()->json(['error' => 'spool_write_failed'], 503);
            }
            unset($decoded, $b64);
        } else {
            // Encrypt storage URL / provider fallback descriptor with bounded TTL
            $encryptedRef = Crypt::encryptString(json_encode([
                'ref' => $mediaRef,
                'fallback' => $normalized['fallback'],
            ], JSON_THROW_ON_ERROR));
            $mediaRefExpires = now()->addHours(6);
        }

        $waSettings = $event->whatsappSettings();

        try {
            $dispatched = DB::transaction(function () use ($event, $key, $normalized, $spoolKey, $encryptedRef, $mediaRefExpires, $allowedInstance, $allowedGroup, $allowFromMe, $waSettings, $presSettings): ?array {
                $existing = DB::table('inbox_messages')
                    ->where('provider', 'evolution_go')
                    ->where('instance_id', $key['instanceId'])
                    ->where('group_id', $key['groupJid'])
                    ->where('message_id', $key['messageId'])
                    ->first();

                if ($existing !== null) {
                    if ($spoolKey !== null) {
                        @unlink($this->storage->absolutePath($spoolKey));
                    }

                    return null;
                }

                $inboxId = DB::table('inbox_messages')->insertGetId([
                    'event_id' => $event->id,
                    'provider' => 'evolution_go',
                    'instance_id' => $key['instanceId'],
                    'group_id' => $key['groupJid'],
                    'message_id' => $key['messageId'],
                    'participant' => $key['participant'],
                    'sender_alt' => $key['senderAlt'] ?: null,
                    'from_me' => (bool) ($key['fromMe'] ?? false),
                    'sender_name' => $normalized['senderName'] ?? null,
                    'provider_sent_at' => $normalized['providerSentAt'] ?? null,
                    'kind' => $normalized['type'],
                    'caption' => $normalized['caption'],
                    'media_ref_encrypted' => $encryptedRef,
                    'media_ref_expires_at' => $mediaRefExpires,
                    'spool_key' => $spoolKey,
                    'received_at' => now(),
                    'status' => 'queued',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $mediaPublicId = strtolower((string) Str::ulid());
                $storageKey = $spoolKey ?? ('pending/'.$mediaPublicId);

                if ($spoolKey !== null) {
                    $absSpool = $this->storage->absolutePath($spoolKey);
                    $sniff = $this->storage->sniffAndValidate($absSpool);
                    $spoolBytes = (int) (filesize($absSpool) ?: 0);
                    if ($spoolBytes > 0 && !$this->storage->reserveQuota($event->id, $spoolBytes)) {
                        @unlink($absSpool);
                        DB::table('inbox_messages')->where('id', $inboxId)->update([
                            'status' => 'failed',
                            'spool_key' => null,
                            'error_code' => 'quota_exceeded',
                            'updated_at' => now(),
                        ]);

                        return [
                            'quota_exceeded' => true,
                            'inbox_id' => $inboxId,
                            'type' => $sniff['kind'],
                            'bytes' => $spoolBytes,
                        ];
                    }
                    $origKey = $this->storage->originalKey($event->id, $mediaPublicId, $sniff['ext']);
                    $stored = $this->storage->atomicMoveIntoStorage($absSpool, $origKey);
                    $storageKey = $stored['storage_key'];
                    $bytes = $stored['bytes'];
                    $sha = $stored['checksum_sha256'];
                    $mime = $sniff['mime'];
                    $mediaType = $sniff['kind'];
                    $status = 'queued';
                    $needsDownload = false;
                } else {
                    $bytes = 0;
                    $sha = null;
                    $mime = null;
                    $mediaType = $normalized['type'];
                    $status = 'received';
                    $needsDownload = true;
                }

                $sourceId = DB::table('media_sources')->insertGetId([
                    'event_id' => $event->id,
                    'kind' => 'whatsapp',
                    'whatsapp_inbox_id' => $inboxId,
                    'upload_file_id' => null,
                    'created_at' => now(),
                ]);

                $mediaId = DB::table('media')->insertGetId([
                    'public_id' => $mediaPublicId,
                    'event_id' => $event->id,
                    'source_id' => $sourceId,
                    'media_type' => $mediaType,
                    'mime' => $mime,
                    'bytes' => $bytes,
                    'storage_key' => $storageKey,
                    'checksum_sha256' => $sha,
                    'processing_status' => $status,
                    'safety_status' => 'pending',
                    'active_generation' => 1,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('media_editorial')->insert([
                    'media_id' => $mediaId,
                    'hidden' => false,
                    'featured' => false,
                    'feature_sequence' => null,
                    'revision' => 0,
                    'updated_at' => now(),
                ]);

                DB::table('processing_runs')->insert([
                    'media_id' => $mediaId,
                    'stage' => $needsDownload ? 'download' : 'process',
                    'generation' => 1,
                    'state' => 'pending',
                    'attempts' => 0,
                    'fencing_token' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $processingIntentId = null;
                if (!empty($waSettings['processing_reaction_enabled'])) {
                    $procEmoji = (string) ($waSettings['processing_reaction_emoji'] ?? '🕒');
                    try {
                        $procEnvelope = Contract::reaction($key, $allowedInstance, $allowedGroup, $procEmoji, $allowFromMe);
                        $procState = $this->evogo->isLiveOutboundAllowed() ? 'pending' : 'dry_run';
                        $insertedProc = DB::table('reaction_intents')->insertOrIgnore([
                            'event_id' => $event->id,
                            'inbox_id' => $inboxId,
                            'purpose' => 'processing_reaction',
                            'kind' => 'reaction',
                            'emoji' => $procEmoji,
                            'preview_text' => "Recebido {$procEmoji}",
                            'payload_json' => json_encode($procEnvelope, JSON_UNESCAPED_UNICODE),
                            'state' => $procState,
                            'attempts' => 0,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                        if ($insertedProc > 0 && $procState === 'pending') {
                            $pid = DB::table('reaction_intents')
                                ->where('inbox_id', $inboxId)
                                ->where('purpose', 'processing_reaction')
                                ->value('id');
                            if ($pid !== null) {
                                $processingIntentId = (int) $pid;
                            }
                        }
                    } catch (InvalidArgumentException) {
                        // Never block media ingestion if reaction envelope fails allowlist
                    }
                }

                // If authorized own-account image arrived with caption while V19 flag ON, stage waiting_media presentation atomically
                $captionPresentation = null;
                if (
                    $mediaType === 'image'
                    && !empty($normalized['authorizedForPresentation'])
                    && is_string($normalized['caption'] ?? null)
                    && trim((string) $normalized['caption']) !== ''
                ) {
                    $captionPresentation = $this->presentations->createWaitingFromWhatsAppImageCaptionInTx(
                        (int) $event->id,
                        (int) $inboxId,
                        (int) $mediaId,
                        $mediaPublicId,
                        (string) $key['messageId'],
                        (string) $normalized['caption'],
                        (int) $presSettings['default_duration_seconds'],
                        (int) $presSettings['default_ttl_minutes'],
                    );
                }

                return [
                    'inbox_id' => $inboxId,
                    'media_id' => $mediaId,
                    'media_public_id' => $mediaPublicId,
                    'type' => $mediaType,
                    'bytes' => $bytes,
                    'mime' => $mime,
                    'needs_download' => $needsDownload,
                    'processing_intent_id' => $processingIntentId,
                    'caption_presentation' => $captionPresentation,
                ];
            });
        } catch (QueryException $e) {
            if ($spoolKey !== null) {
                @unlink($this->storage->absolutePath($spoolKey));
            }
            if ((string) $e->getCode() === '23505') {
                $this->audit->record('webhook', 'deduplicated', 'info', [
                    'from_me' => (bool) ($key['fromMe'] ?? false),
                    'media_type' => $normalized['type'],
                ], $event->id, durationMs: (int) round((microtime(true) - $startedAt) * 1000));

                return response()->json(['ok' => true, 'deduplicated' => true], 200);
            }
            $this->audit->record('webhook', 'db_error', 'error', [
                'error' => mb_substr($e->getMessage(), 0, 240),
            ], $event->id);
            throw $e;
        } catch (Throwable $e) {
            if ($spoolKey !== null) {
                @unlink($this->storage->absolutePath($spoolKey));
            }
            $this->audit->record('webhook', 'ingest_error', 'error', [
                'media_type' => $normalized['type'],
                'transport' => $mediaRef['kind'],
                'error' => mb_substr($e->getMessage(), 0, 240),
            ], $event->id);
            throw $e;
        }

        if ($dispatched === null) {
            $this->audit->record('webhook', 'deduplicated', 'info', [
                'from_me' => (bool) ($key['fromMe'] ?? false),
                'media_type' => $normalized['type'],
            ], $event->id, durationMs: (int) round((microtime(true) - $startedAt) * 1000));

            return response()->json(['ok' => true, 'deduplicated' => true], 200);
        }

        if (!empty($dispatched['quota_exceeded'])) {
            $this->audit->record('webhook', 'quota_exceeded', 'warning', [
                'media_type' => $dispatched['type'],
                'bytes' => $dispatched['bytes'],
                'transport' => $mediaRef['kind'],
            ], $event->id, inboxId: (int) $dispatched['inbox_id'], durationMs: (int) round((microtime(true) - $startedAt) * 1000));

            return response()->json(['ok' => true, 'decision' => 'quota_exceeded'], 200);
        }

        $capPres = $dispatched['caption_presentation'] ?? null;
        if (is_array($capPres) && empty($capPres['created']) && !empty($capPres['error']) && $capPres['error'] !== 'duplicate') {
            $this->audit->record('presentation', 'caption_parse_rejected', 'warning', [
                'source' => 'whatsapp',
                'kind' => 'image_caption',
                'error' => $capPres['error'],
            ], $event->id, $dispatched['media_public_id'], $dispatched['inbox_id']);
        }

        $this->audit->record('webhook', 'accepted', 'info', [
            'auth_via' => $authVia,
            'media_type' => $dispatched['type'],
            'mime' => $dispatched['mime'],
            'bytes' => $dispatched['bytes'],
            'transport' => $mediaRef['kind'],
            'from_me' => (bool) ($key['fromMe'] ?? false),
            'participant' => $key['participant'],
            'payload_bytes' => $payloadBytes,
            'processing_reaction_queued' => !empty($dispatched['processing_intent_id']),
            'caption_presentation_staged' => !empty($capPres['created']),
        ], $event->id, $dispatched['media_public_id'], $dispatched['inbox_id'], durationMs: (int) round((microtime(true) - $startedAt) * 1000));

        // React immediately with reception clock (🕒) before/alongside media processing
        if (!empty($dispatched['processing_intent_id'])) {
            $this->dispatcher->dispatch(
                new SendWhatsAppOutboundJob((int) $dispatched['processing_intent_id']),
                'reaction',
                'whatsapp_outbound',
                $event->id,
                $dispatched['media_public_id'],
                $dispatched['inbox_id'],
            );
        }
        if ($dispatched['needs_download']) {
            // Always download on `inbound` (isolated egress worker; video worker stays internal-only)
            $this->dispatcher->dispatch(
                new DownloadWhatsAppMediaJob($dispatched['inbox_id'], $dispatched['media_id']),
                'inbound',
                'download',
                $event->id,
                $dispatched['media_public_id'],
                $dispatched['inbox_id'],
            );
        } else {
            $q = $dispatched['type'] === 'video' ? 'video' : 'whatsapp-photo';
            $this->dispatcher->dispatch(
                new ProcessMediaJob($dispatched['media_id'], 1),
                $q,
                'processing',
                $event->id,
                $dispatched['media_public_id'],
                $dispatched['inbox_id'],
            );
        }

        return response()->json(['ok' => true], 200);
    }

    /**
     * Extract non-PII structural metadata from raw Evolution Go payload for bug hunting.
     */
    private function summarizeShape(array $payload): array
    {
        $d = is_array($payload['data'] ?? null) ? $payload['data'] : [];
        $info = is_array($d['Info'] ?? ($d['info'] ?? null)) ? ($d['Info'] ?? $d['info']) : [];
        $msg = is_array($d['Message'] ?? ($d['message'] ?? null)) ? ($d['Message'] ?? $d['message']) : [];

        $fromMe = $info['IsFromMe'] ?? $info['isFromMe'] ?? null;
        $isGroup = $info['IsGroup'] ?? $info['isGroup'] ?? null;

        return [
            'event_type' => is_string($payload['event'] ?? null) ? mb_substr($payload['event'], 0, 40) : null,
            'from_me' => is_bool($fromMe) ? $fromMe : null,
            'is_group' => is_bool($isGroup) ? $isGroup : null,
            'top_keys' => array_slice(array_keys($payload), 0, 12),
            'data_keys' => array_slice(array_keys($d), 0, 12),
            'message_keys' => array_slice(array_keys($msg), 0, 12),
            'inline_payload_loc' => isset($msg['base64']) ? 'Message' : (isset($d['base64']) ? 'data' : (isset($payload['base64']) ? 'root' : 'none')),
        ];
    }
}
