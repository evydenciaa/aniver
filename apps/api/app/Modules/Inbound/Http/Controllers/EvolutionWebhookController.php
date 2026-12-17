<?php
declare(strict_types=1);

namespace App\Modules\Inbound\Http\Controllers;

use App\Modules\Inbound\Jobs\DownloadWhatsAppMediaJob;
use App\Modules\Inbound\Jobs\SendWhatsAppOutboundJob;
use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Models\Event;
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
 * Enqueues immediate reception reaction (🕒) and never stores raw payloads or base64 blobs in DB/Redis/logs.
 */
class EvolutionWebhookController
{
    public function __construct(
        private readonly StorageService $storage,
        private readonly EvolutionGoClient $evogo,
    ) {}

    public function handle(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'unavailable'], 503);
        }

        if (!config('aniver.evogo.enabled')) {
            return response()->json(['error' => 'disabled'], 403);
        }

        $payload = $request->all();
        if (!is_array($payload)) {
            return response()->json(['error' => 'invalid_payload'], 400);
        }

        // Authenticate transport (constant-time compare on webhook secret header or instance token)
        $webhookSecret = (string) config('aniver.evogo.webhook_secret', '');
        $instanceToken = (string) config('aniver.evogo.instance_token', '');
        $providedHeader = (string) $request->header('X-Webhook-Secret', $request->header('apikey', ''));
        $providedBodyToken = is_string($payload['instanceToken'] ?? null) ? $payload['instanceToken'] : '';

        $authed = false;
        if ($webhookSecret !== '' && $providedHeader !== '' && hash_equals($webhookSecret, $providedHeader)) {
            $authed = true;
        }
        if (!$authed && $instanceToken !== '' && $providedBodyToken !== '' && hash_equals($instanceToken, $providedBodyToken)) {
            $authed = true;
        }
        if (!$authed) {
            return response()->json(['error' => 'unauthorized'], 401);
        }

        // Strip secret token from payload immediately before any further processing
        unset($payload['instanceToken']);

        $allowedInstance = (string) config('aniver.evogo.instance_id', '');
        $allowedGroup = (string) config('aniver.evogo.allowed_group_jid', '');

        try {
            $normalized = Contract::normalize($payload, $allowedInstance, $allowedGroup);
        } catch (InvalidArgumentException) {
            return response()->json(['error' => 'misconfigured_allowlist'], 503);
        }

        if ($normalized['decision'] === 'ignore') {
            return response()->json(['ok' => true, 'decision' => 'ignored'], 200);
        }

        $key = $normalized['key'];

        // Text messages remain strictly private for admin/operator (never create media)
        if ($normalized['decision'] === 'text') {
            DB::table('inbox_messages')->insertOrIgnore([
                'event_id' => $event->id,
                'provider' => 'evolution_go',
                'instance_id' => $key['instanceId'],
                'group_id' => $key['groupJid'],
                'message_id' => $key['messageId'],
                'participant' => $key['participant'],
                'sender_alt' => $key['senderAlt'] ?: null,
                'kind' => 'text',
                'text_body' => $normalized['text'],
                'quoted_message_id' => $normalized['quotedId'],
                'received_at' => now(),
                'status' => 'processed',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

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
            $maxInline = (int) config('aniver.evogo.max_inline_base64_bytes', 25 * 1024 * 1024);
            if (strlen($b64) > (int) ceil($maxInline * 1.4)) {
                return response()->json(['error' => 'payload_too_large'], 413);
            }
            $decoded = base64_decode($b64, true);
            if ($decoded === false || $decoded === '') {
                return response()->json(['error' => 'invalid_media_encoding'], 422);
            }
            $spoolKey = 'spool/whatsapp/'.strtolower((string) Str::ulid()).'.bin';
            $abs = $this->storage->absolutePath($spoolKey);
            $this->storage->ensureDirFor($abs);
            $tmp = $abs.'.tmp';
            if (file_put_contents($tmp, $decoded, LOCK_EX) === false || !@rename($tmp, $abs)) {
                @unlink($tmp);

                return response()->json(['error' => 'spool_write_failed'], 503);
            }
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
            $dispatched = DB::transaction(function () use ($event, $key, $normalized, $spoolKey, $encryptedRef, $mediaRefExpires, $allowedInstance, $allowedGroup, $waSettings): ?array {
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

                $sourceId = DB::table('media_sources')->insertGetId([
                    'event_id' => $event->id,
                    'kind' => 'whatsapp',
                    'whatsapp_inbox_id' => $inboxId,
                    'upload_file_id' => null,
                    'created_at' => now(),
                ]);

                $mediaPublicId = strtolower((string) Str::ulid());
                $storageKey = $spoolKey ?? ('pending/'.$mediaPublicId);

                if ($spoolKey !== null) {
                    $absSpool = $this->storage->absolutePath($spoolKey);
                    $sniff = $this->storage->sniffAndValidate($absSpool);
                    $origKey = $this->storage->originalKey($event->id, $mediaPublicId, $sniff['ext']);
                    $stored = $this->storage->atomicMoveIntoStorage($absSpool, $origKey);
                    $storageKey = $stored['storage_key'];
                    $bytes = $stored['bytes'];
                    $sha = $stored['checksum_sha256'];
                    $mime = $sniff['mime'];
                    $status = 'queued';
                    $needsDownload = false;
                } else {
                    $bytes = 0;
                    $sha = null;
                    $mime = null;
                    $status = 'received';
                    $needsDownload = true;
                }

                $mediaId = DB::table('media')->insertGetId([
                    'public_id' => $mediaPublicId,
                    'event_id' => $event->id,
                    'source_id' => $sourceId,
                    'media_type' => $normalized['type'],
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
                        $procEnvelope = Contract::reaction($key, $allowedInstance, $allowedGroup, $procEmoji);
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

                return [
                    'inbox_id' => $inboxId,
                    'media_id' => $mediaId,
                    'type' => $normalized['type'],
                    'needs_download' => $needsDownload,
                    'processing_intent_id' => $processingIntentId,
                ];
            });
        } catch (QueryException $e) {
            // Concurrent duplicate webhook delivery hit UNIQUE(provider,instance_id,group_id,message_id)
            if ($spoolKey !== null) {
                @unlink($this->storage->absolutePath($spoolKey));
            }
            if ((string) $e->getCode() === '23505') {
                return response()->json(['ok' => true, 'deduplicated' => true], 200);
            }
            throw $e;
        } catch (Throwable $e) {
            if ($spoolKey !== null) {
                @unlink($this->storage->absolutePath($spoolKey));
            }
            throw $e;
        }

        if ($dispatched !== null) {
            // React immediately with reception clock (🕒) before/alongside media processing
            if (!empty($dispatched['processing_intent_id'])) {
                SendWhatsAppOutboundJob::dispatch((int) $dispatched['processing_intent_id'])->onQueue('reaction');
            }
            if ($dispatched['needs_download']) {
                // Always download on `inbound` (worker-core has isolated egress; worker-video stays internal-only)
                DownloadWhatsAppMediaJob::dispatch($dispatched['inbox_id'], $dispatched['media_id'])->onQueue('inbound');
            } else {
                $q = $dispatched['type'] === 'video' ? 'video' : 'whatsapp-photo';
                ProcessMediaJob::dispatch($dispatched['media_id'], 1)->onQueue($q);
            }
        }

        return response()->json(['ok' => true], 200);
    }
}
