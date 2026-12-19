<?php
declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Editorial\Services\EditorialService;
use App\Modules\Inbound\Jobs\DownloadWhatsAppMediaJob;
use App\Modules\Inbound\Jobs\SendWhatsAppOutboundJob;
use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Models\User;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Publication\Services\ReconcilerService;
use App\Modules\WhatsApp\EvolutionGo\EvolutionGoClient;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Real PostgreSQL + Redis + libvips/FFmpeg integration & concurrency suite.
 * Covers F02-DB, E02, E05, E07, E08, E10, and Wall CAS contracts without mocks.
 */
final class PostgreSqlIntegrationTest extends TestCase
{
    private string $storageRoot;
    private Event $event;
    private User $admin;
    private User $operator;

    protected function setUp(): void
    {
        parent::setUp();

        if (config('database.default') !== 'pgsql') {
            $this->markTestSkipped('Requires real PostgreSQL (DB_CONNECTION=pgsql).');
        }

        $this->storageRoot = sys_get_temp_dir().'/aniver_int_'.bin2hex(random_bytes(4));
        mkdir($this->storageRoot, 0770, true);
        config([
            'aniver.mode' => 'production',
            'aniver.environment' => 'e2e',
            'aniver.media.storage_root' => $this->storageRoot,
            'aniver.tus.hook_secret' => 'test-tus-secret',
            'aniver.evogo.enabled' => true,
            'aniver.evogo.dry_run' => true,
            'aniver.evogo.instance_id' => 'inst-e2e',
            'aniver.evogo.instance_token' => 'tok-e2e',
            'aniver.evogo.allowed_group_jid' => '120363000000000001@g.us',
            'aniver.evogo.webhook_secret' => 'wh-secret-e2e',
            'broadcasting.default' => 'null',
            'queue.default' => 'sync',
        ]);

        Artisan::call('migrate:fresh');
        Artisan::call('aniver:bootstrap-event', [
            '--access-mode' => 'private',
            '--manual-auto-publish' => '1',
            '--whatsapp-auto-publish' => '1',
        ]);

        $this->event = Event::current();
        $this->admin = User::query()->create([
            'username' => 'admin_e2e',
            'name' => 'Admin E2E',
            'password' => Hash::make('secret-pass-123'),
            'role' => 'admin',
            'active' => true,
        ]);
        $this->operator = User::query()->create([
            'username' => 'op_e2e',
            'name' => 'Operator E2E',
            'password' => Hash::make('secret-op-123'),
            'role' => 'operator',
            'active' => true,
        ]);
    }

    public function testSecurityFailClosedAdminAndPrivateGallery(): void
    {
        $this->getJson('/api/health')
            ->assertOk()
            ->assertJson(['mode' => 'production', 'environment' => 'e2e']);

        // E08: anonymous admin rejected 401
        $this->getJson('/api/admin/diagnostics')->assertStatus(401);
        $this->postJson('/api/admin/uploads/batches', ['operation_id' => 'op-1'])->assertStatus(401);

        // Private gallery fail-closed for unauthenticated client (403)
        $this->getJson('/api/public/gallery/media')->assertStatus(403);
        $this->getJson('/api/public/wall/state')->assertStatus(403);

        // Switch event to public_link explicitly -> 200
        $this->event->update(['access_mode' => 'public_link']);
        $this->getJson('/api/public/gallery/media')
            ->assertOk()
            ->assertJson(['watermark' => 0, 'items' => []]);
    }

    public function testE02DuplicateWebhookDeliveriesDeduplicateCleanly(): void
    {
        $this->event->update(['access_mode' => 'public_link']);

        $jpegBytes = $this->createSyntheticJpegBytes(160, 120);
        $payload = [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-DUP-001',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999999999@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg', 'caption' => 'privado'],
                    'base64' => base64_encode($jpegBytes),
                ],
            ],
        ];

        // Wrong secret -> 401
        $this->postJson('/api/webhooks/evolution-go', array_merge($payload, ['instanceToken' => 'bad']), [
            'X-Webhook-Secret' => 'wrong',
        ])->assertStatus(401);

        // 20 duplicate deliveries -> exactly 1 inbox, 1 media, 1 published_sequence
        for ($i = 0; $i < 20; $i++) {
            $this->postJson('/api/webhooks/evolution-go', $payload, [
                'X-Webhook-Secret' => 'wh-secret-e2e',
            ])->assertOk();
        }

        self::assertSame(1, DB::table('inbox_messages')->count());
        self::assertSame(1, DB::table('media')->count());
        $media = DB::table('media')->first();
        self::assertSame('ready', $media->processing_status);
        self::assertSame(1, (int) $media->published_sequence);

        // Text message stays private for admin only
        $textPayload = $payload;
        $textPayload['data']['Info']['ID'] = 'WAMID-TEXT-001';
        $textPayload['data']['Message'] = ['conversation' => 'Parabens privado'];
        $this->postJson('/api/webhooks/evolution-go', $textPayload, ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        self::assertSame(1, DB::table('media')->count());

        // Public gallery sees 1 item without caption or original path
        $resp = $this->getJson('/api/public/gallery/media')->assertOk();
        self::assertCount(1, $resp->json('items'));
        self::assertStringNotContainsString('privado', json_encode($resp->json()));

        // Direct original access never allowed
        $this->get('/media/'.$media->public_id.'/original/1')->assertStatus(404);

        // Variant delivery works (200)
        $this->get('/media/'.$media->public_id.'/wall_1920/1')->assertOk();

        // Hide revokes variant delivery and emits remove tombstone; restore preserves original seq
        $editorial = app(EditorialService::class);
        $hideRes = $editorial->mutate($this->event->id, $media->public_id, $this->admin->id, 'op-hide-1', 'hide', 0);
        self::assertTrue($hideRes['hidden']);
        $this->get('/media/'.$media->public_id.'/wall_1920/1')->assertStatus(404);

        // Idempotent receipt replay (PostgreSQL jsonb normalizes object key order)
        $replay = $editorial->mutate($this->event->id, $media->public_id, $this->admin->id, 'op-hide-1', 'hide', 0);
        ksort($hideRes);
        ksort($replay);
        self::assertSame($hideRes, $replay);

        // Restore keeps original published_sequence = 1
        $restoreRes = $editorial->mutate($this->event->id, $media->public_id, $this->admin->id, 'op-restore-1', 'restore', 1);
        self::assertFalse($restoreRes['hidden']);
        self::assertSame(1, $restoreRes['published_sequence']);
        $this->get('/media/'.$media->public_id.'/wall_1920/1')->assertOk();

        // Change log contains upsert -> remove -> upsert in exact contiguous sequence 1, 2, 3
        $changes = $this->getJson('/api/public/changes?after=0')->assertOk()->json('changes');
        self::assertSame([1, 2, 3], array_column($changes, 'change_sequence'));
        self::assertSame(['upsert', 'remove', 'upsert'], array_column($changes, 'operation'));
    }

    public function testE07ReconcilerPublishesStragglersWithoutDuplication(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $jpegBytes = $this->createSyntheticJpegBytes(120, 90);
        $tmp = $this->storageRoot.'/straggler.jpg';
        file_put_contents($tmp, $jpegBytes);

        // Manually simulate committed ready+approved media that crashed before publish dispatch
        $inboxId = DB::table('inbox_messages')->insertGetId([
            'event_id' => $this->event->id,
            'provider' => 'evolution_go',
            'instance_id' => 'inst-e2e',
            'group_id' => '120363000000000001@g.us',
            'message_id' => 'WAMID-STRAG-1',
            'participant' => '5548999999999@s.whatsapp.net',
            'kind' => 'image',
            'received_at' => now(),
            'status' => 'processed',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $sourceId = DB::table('media_sources')->insertGetId([
            'event_id' => $this->event->id,
            'kind' => 'whatsapp',
            'whatsapp_inbox_id' => $inboxId,
            'created_at' => now(),
        ]);
        $mediaId = DB::table('media')->insertGetId([
            'public_id' => '01jfstraggler0000000000001',
            'event_id' => $this->event->id,
            'source_id' => $sourceId,
            'media_type' => 'image',
            'mime' => 'image/jpeg',
            'width' => 120,
            'height' => 90,
            'bytes' => strlen($jpegBytes),
            'storage_key' => 'originals/1/straggler.jpg',
            'checksum_sha256' => hash('sha256', $jpegBytes),
            'processing_status' => 'ready',
            'safety_status' => 'approved',
            'active_generation' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('media_editorial')->insert(['media_id' => $mediaId, 'hidden' => false, 'featured' => false, 'revision' => 0, 'updated_at' => now()]);
        DB::table('media_variants')->insert([
            'media_id' => $mediaId,
            'variant_key' => 'wall_1920',
            'generation' => 1,
            'storage_key' => 'variants/1/straggler/g1/wall_1920.jpg',
            'mime' => 'image/jpeg',
            'width' => 120,
            'height' => 90,
            'bytes' => strlen($jpegBytes),
            'checksum_sha256' => hash('sha256', $jpegBytes),
            'confirmed' => true,
            'created_at' => now(),
        ]);

        $stats1 = app(ReconcilerService::class)->runOnce();
        self::assertSame(1, $stats1['published_stragglers']);
        $stats2 = app(ReconcilerService::class)->runOnce();
        self::assertSame(0, $stats2['published_stragglers']);
    }

    public function testE08AndE10UploadOwnershipQuotaAndWallCas(): void
    {
        $this->actingAs($this->operator);
        $batch = $this->postJson('/api/admin/uploads/batches', ['operation_id' => 'op-b1'])
            ->assertStatus(201)
            ->json('batch');

        // Exceeds image limit -> 413
        $this->postJson('/api/admin/uploads/batches/'.$batch['id'].'/files', [
            'files' => [[
                'client_file_id' => 'f-big',
                'name' => 'huge.jpg',
                'kind' => 'image',
                'bytes' => 90 * 1024 * 1024,
            ]],
        ])->assertStatus(413);

        // Shrink event quota to trigger 429 + Retry-After
        $this->event->update(['quota_bytes' => 1024, 'used_bytes' => 1000]);
        $this->postJson('/api/admin/uploads/batches/'.$batch['id'].'/files', [
            'files' => [[
                'client_file_id' => 'f-quota',
                'name' => 'ok.jpg',
                'kind' => 'image',
                'bytes' => 500,
            ]],
        ])->assertStatus(429)->assertHeader('Retry-After');

        // Wall settings CAS conflict
        $this->actingAs($this->admin);
        $this->patchJson('/api/admin/wall/settings', ['expected_revision' => 1, 'feature_interval' => 7])->assertOk();
        $this->patchJson('/api/admin/wall/settings', ['expected_revision' => 1, 'feature_interval' => 9])->assertStatus(409);

        // Wall pairing & monotonic heartbeat + structured 409 stale_seq recovery + session_replaced
        $pair = $this->postJson('/api/wall/pair', ['player_id' => 'tv-main'])->assertStatus(201)->json();
        $tok = $pair['session_token'];
        $this->withHeader('Authorization', 'Bearer '.$tok)
            ->postJson('/api/wall/heartbeat', ['heartbeat_seq' => 5])
            ->assertOk();
        $staleResp = $this->withHeader('Authorization', 'Bearer '.$tok)
            ->postJson('/api/wall/heartbeat', ['heartbeat_seq' => 3])
            ->assertStatus(409)
            ->assertJson([
                'error' => 'stale_heartbeat_or_session',
                'reason' => 'stale_seq',
                'current_heartbeat_seq' => 5,
            ]);
        // Recovering immediately with current_heartbeat_seq + 1 succeeds 200 OK
        $this->withHeader('Authorization', 'Bearer '.$tok)
            ->postJson('/api/wall/heartbeat', ['heartbeat_seq' => ((int) $staleResp->json('current_heartbeat_seq')) + 1])
            ->assertOk();
    }

    public function testWhatsAppEmojiReactionsQuotedRepliesAndLiveOutboundLifecycle(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        config([
            'aniver.evogo.base_url' => 'https://evogo.test',
            'aniver.evogo.enabled' => true,
            'aniver.evogo.dry_run' => false,
            'aniver.evogo.processing_reaction_enabled' => true,
            'aniver.evogo.processing_reaction_emoji' => '🕒',
            'aniver.evogo.reaction_enabled' => true,
            'aniver.evogo.reaction_emoji' => '📸',
            'aniver.evogo.outbound_rate_per_second' => 10,
        ]);

        // Admin updates emoji settings (🕒 on reception -> 📸 on publish) and verifies operator cannot change admin-only settings
        $this->actingAs($this->operator)
            ->patchJson('/api/admin/whatsapp/settings', ['reaction_emoji' => '📸'])
            ->assertStatus(403);

        $this->actingAs($this->admin)
            ->patchJson('/api/admin/whatsapp/settings', [
                'processing_reaction_enabled' => true,
                'processing_reaction_emoji' => '🕒',
                'reaction_enabled' => true,
                'reaction_emoji' => '📸',
                'auto_reply_text_enabled' => false,
            ])
            ->assertOk()
            ->assertJsonPath('settings.processing_reaction_emoji', '🕒')
            ->assertJsonPath('settings.reaction_emoji', '📸');

        Http::fake([
            'https://evogo.test/message/react' => Http::sequence()
                ->push(['data' => ['Info' => ['ID' => 'REACT-PROC-01']]], 200)
                ->push(['data' => ['Info' => ['ID' => 'REACT-PUB-01']]], 200)
                ->push(['data' => ['Info' => ['ID' => 'REACT-MAN-01']]], 200)
                ->push(['error' => 'upstream_timeout'], 502),
            'https://evogo.test/send/text' => Http::response(['data' => ['Info' => ['ID' => 'REPLY-MSG-01']]], 200),
            // Real Evolution Go 0.7.3 PascalCase response shape
            'https://evogo.test/instance/status' => Http::response([
                'data' => ['Connected' => true, 'LoggedIn' => true, 'Name' => 'Test Instance'],
                'message' => 'success',
            ], 200),
        ]);

        $jpegBytes = $this->createSyntheticJpegBytes(160, 120);
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-EMOJI-001',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999999999@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg'],
                    'base64' => base64_encode($jpegBytes),
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        // Both processing_reaction (🕒) and published_reaction (📸) must have been sent in sequence
        $procIntent = DB::table('reaction_intents')->where('purpose', 'processing_reaction')->first();
        self::assertNotNull($procIntent);
        self::assertSame('🕒', $procIntent->emoji);
        self::assertSame('sent', $procIntent->state);
        self::assertSame('REACT-PROC-01', $procIntent->provider_message_id);

        $autoIntent = DB::table('reaction_intents')->where('purpose', 'published_reaction')->first();
        self::assertNotNull($autoIntent);
        self::assertSame('📸', $autoIntent->emoji);
        self::assertSame('sent', $autoIntent->state);
        self::assertSame('REACT-PUB-01', $autoIntent->provider_message_id);

        // Admin sends manual emoji reaction 👍 and quoted reply with emojis
        $inboxId = (int) $autoIntent->inbox_id;
        $this->actingAs($this->admin)
            ->postJson('/api/admin/whatsapp/react', [
                'inbox_id' => $inboxId,
                'emoji' => '👍',
                'operation_id' => 'op-react-1',
            ])
            ->assertStatus(202)
            ->assertJsonPath('intent.emoji', '👍');

        $this->actingAs($this->admin)
            ->postJson('/api/admin/whatsapp/reply', [
                'inbox_id' => $inboxId,
                'text' => '📸 Foto incrível no telão! ✨🎉',
                'operation_id' => 'op-reply-1',
            ])
            ->assertStatus(202);

        $replyRow = DB::table('reaction_intents')->where('operation_id', 'op-reply-1')->first();
        self::assertNotNull($replyRow);
        self::assertSame('sent', $replyRow->state);
        self::assertSame('REPLY-MSG-01', $replyRow->provider_message_id);

        // Status endpoint parses PascalCase Connected/LoggedIn without leaking secrets
        $statusResp = $this->actingAs($this->admin)->getJson('/api/admin/whatsapp/status?fresh=1')->assertOk();
        self::assertTrue($statusResp->json('connected'));
        self::assertStringNotContainsString('tok-e2e', json_encode($statusResp->json()));

        // Diagnostics includes all 8 queues including `reaction` + intents breakdown (4 sent: 🕒, 📸, 👍, reply)
        $diag = $this->actingAs($this->admin)->getJson('/api/admin/diagnostics')->assertOk()->json();
        self::assertArrayHasKey('reaction', $diag['queues']);
        self::assertSame(4, (int) ($diag['reaction_intents']['sent'] ?? 0));

        // 5xx ambiguous error (4th call in Http::sequence) must mark intent `unknown` (never blindly resend)
        $this->actingAs($this->admin)
            ->postJson('/api/admin/whatsapp/react', [
                'inbox_id' => $inboxId,
                'emoji' => '❤️',
                'operation_id' => 'op-react-502',
            ])
            ->assertStatus(202);
        $ambig = DB::table('reaction_intents')->where('operation_id', 'op-react-502')->first();
        self::assertSame('unknown', $ambig->state);

        // Admin can toggle event access_mode and trigger reconciler
        $this->actingAs($this->admin)
            ->patchJson('/api/admin/event/settings', ['access_mode' => 'private'])
            ->assertOk()
            ->assertJsonPath('event.access_mode', 'private');
        $this->actingAs($this->admin)
            ->postJson('/api/admin/ops/reconcile')
            ->assertOk()
            ->assertJson(['ok' => true]);
    }

    public function testConnectedPhoneFromMeMediaAntiLoopAndAuditLogs(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        config([
            'aniver.evogo.base_url' => 'https://evogo.test',
            'aniver.evogo.enabled' => true,
            'aniver.evogo.dry_run' => false,
            'aniver.evogo.allow_from_me' => true,
            'aniver.evogo.processing_reaction_enabled' => true,
            'aniver.evogo.processing_reaction_emoji' => '🕒',
            'aniver.evogo.reaction_enabled' => true,
            'aniver.evogo.reaction_emoji' => '📸',
            'aniver.evogo.outbound_rate_per_second' => 10,
        ]);

        $sentBodies = [];
        Http::fake([
            'https://evogo.test/message/react' => function ($request) use (&$sentBodies) {
                $sentBodies[] = $request->data();
                $id = count($sentBodies) === 1 ? 'SELF-REACT-PROC-01' : 'SELF-REACT-PUB-01';

                return Http::response(['data' => ['Info' => ['ID' => $id]]], 200);
            },
        ]);

        $jpegBytes = $this->createSyntheticJpegBytes(180, 120);
        $b64 = base64_encode($jpegBytes);

        // 1. Photo sent directly from the connected phone (IsFromMe=true, data.base64)
        $resp = $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'base64' => $b64,
                'Info' => [
                    'ID' => 'WAMID-SELF-PHOTO-01',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5500000000001@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => true,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg'],
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e']);
        $resp->assertOk()->assertHeader('X-Request-Id');

        $inbox = DB::table('inbox_messages')->where('message_id', 'WAMID-SELF-PHOTO-01')->first();
        self::assertNotNull($inbox);
        self::assertTrue((bool) $inbox->from_me);
        self::assertSame('processed', $inbox->status);
        self::assertGreaterThan(0, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));
        self::assertSame(1, DB::table('media')->count());
        self::assertCount(2, $sentBodies);
        self::assertSame('🕒', $sentBodies[0]['reaction'] ?? null);
        self::assertTrue($sentBodies[0]['fromMe'] ?? false);
        self::assertSame('📸', $sentBodies[1]['reaction'] ?? null);
        self::assertTrue($sentBodies[1]['fromMe'] ?? false);

        // 2. Text sent from connected phone (IsFromMe=true) is strictly ignored (anti-loop layer 1)
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-SELF-TEXT-01',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5500000000001@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => true,
                ],
                'Message' => ['conversation' => 'Mensagem propria nao pode gerar loop'],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])
            ->assertOk()
            ->assertJson(['ok' => true, 'decision' => 'ignored']);

        // 3. Echo matching our own outbound provider_message_id is rejected (anti-loop layer 2)
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'SELF-REACT-PUB-01',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5500000000001@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => true,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg'],
                    'base64' => $b64,
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])
            ->assertOk()
            ->assertJson(['ok' => true, 'decision' => 'ignored']);

        self::assertSame(1, DB::table('media')->count());

        // 4. Audit logs API returns telemetry, ignore reasons, latency metrics, and ZERO leaked secrets
        $auditResp = $this->actingAs($this->admin)
            ->getJson('/api/admin/audit-logs?limit=50')
            ->assertOk();
        $auditJson = json_encode($auditResp->json());
        self::assertStringNotContainsString('tok-e2e', $auditJson);
        self::assertStringNotContainsString('wh-secret-e2e', $auditJson);
        self::assertStringNotContainsString(substr($b64, 0, 24), $auditJson);
        self::assertStringContainsString('"inline_payload_loc":"Message"', $auditJson);

        $summary = $auditResp->json('summary');
        self::assertTrue((bool) ($summary['allow_from_me'] ?? false));
        self::assertSame(1, (int) ($summary['ignored_by_reason']['own_text'] ?? 0));
        self::assertSame(1, (int) ($summary['ignored_by_reason']['self_outbound_echo'] ?? 0));
        self::assertGreaterThanOrEqual(1, (int) ($summary['latency_ms']['photo_processing']['samples'] ?? 0));
        self::assertGreaterThanOrEqual(1, (int) ($summary['latency_ms']['publication_e2e']['samples'] ?? 0));
        self::assertGreaterThanOrEqual(2, (int) ($summary['latency_ms']['whatsapp_outbound']['samples'] ?? 0));

        // 5. WhatsApp inbox API exposes from_me flag for connected phone media
        $inboxResp = $this->actingAs($this->admin)->getJson('/api/admin/whatsapp/messages')->assertOk();
        self::assertTrue((bool) ($inboxResp->json('messages.0.from_me') ?? false));
    }

    public function testAdm05Adm06Adm08Adm12Adm13EditorialMetadataSearchCacheAndRevocation(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $jpegBytes = $this->createSyntheticJpegBytes(180, 120);
        $b64 = base64_encode($jpegBytes);

        // 1. Ingest WhatsApp photo with PushName + Timestamp (ADM08)
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-ADM08-01',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999998888@s.whatsapp.net',
                    'PushName' => 'Camila Convite',
                    'Timestamp' => '2026-12-17T14:30:00Z',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg', 'caption' => 'legenda-privada-adm08'],
                    'base64' => $b64,
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        $media = DB::table('media')->first();
        self::assertNotNull($media);
        $pubId = (string) $media->public_id;

        // 2. ADM12: Anonymous access to admin media endpoints & mutations rejected 401
        $this->getJson('/api/admin/media')->assertStatus(401);
        $this->getJson('/api/admin/media/'.$pubId)->assertStatus(401);
        $this->postJson('/api/admin/media/'.$pubId.'/hide', ['expected_revision' => 0])->assertStatus(401);

        // 3. ADM08: Authenticated admin sees PushName, ISO timestamps, search q, and single-item endpoint
        $adminList = $this->actingAs($this->admin)
            ->getJson('/api/admin/media?source=whatsapp&q=Camila')
            ->assertOk()
            ->json();
        self::assertCount(1, $adminList['items']);
        self::assertSame('Camila Convite', $adminList['items'][0]['senderName']);
        self::assertSame('2026-12-17T14:30:00+00:00', $adminList['items'][0]['timestamps']['sentAt']);
        self::assertNotEmpty($adminList['items'][0]['timestamps']['receivedAt']);
        self::assertNotEmpty($adminList['items'][0]['timestamps']['publishedAt']);

        $single = $this->actingAs($this->admin)->getJson('/api/admin/media/'.$pubId)->assertOk()->json('item');
        self::assertSame($pubId, $single['id']);
        self::assertSame('Camila Convite', $single['senderName']);

        // Public endpoints + ETag/304 MUST NEVER expose senderName, phone, or caption
        $pubGal = $this->getJson('/api/public/gallery/media?limit=24')->assertOk();
        $galEtag = (string) $pubGal->headers->get('ETag');
        self::assertNotSame('', $galEtag);
        $this->withHeader('If-None-Match', $galEtag)
            ->get('/api/public/gallery/media?limit=24')
            ->assertStatus(304);

        $pubWall = $this->getJson('/api/public/wall/state')->assertOk();
        $wallEtag = (string) $pubWall->headers->get('ETag');
        self::assertNotSame('', $wallEtag);
        $this->withHeader('If-None-Match', $wallEtag)
            ->get('/api/public/wall/state')
            ->assertStatus(304);

        $pubCombined = json_encode($pubGal->json()).json_encode($pubWall->json());
        self::assertStringNotContainsString('Camila Convite', $pubCombined);
        self::assertStringNotContainsString('5548999998888', $pubCombined);
        self::assertStringNotContainsString('legenda-privada-adm08', $pubCombined);

        // 4. ADM13: Revocable media Cache-Control MUST NOT be immutable; ETag 304 works; hide immediately revokes 404
        $variantResp = $this->get('/media/'.$pubId.'/wall_1920/1')->assertOk();
        $cc = (string) $variantResp->headers->get('Cache-Control');
        self::assertStringNotContainsString('immutable', strtolower($cc));
        self::assertStringContainsString('must-revalidate', strtolower($cc));
        $varEtag = (string) $variantResp->headers->get('ETag');
        $this->withHeader('If-None-Match', $varEtag)
            ->get('/media/'.$pubId.'/wall_1920/1')
            ->assertStatus(304);

        // 5. ADM05 & ADM06: Operator 1 hides with rev 0 (idempotent replay OK); Operator 2 stale rev 0 -> 409 with current_revision
        $hide1 = $this->actingAs($this->admin)
            ->withHeader('Idempotency-Key', 'adm06-op-1')
            ->postJson('/api/admin/media/'.$pubId.'/hide', ['expected_revision' => 0])
            ->assertOk()
            ->json();
        self::assertTrue($hide1['hidden']);
        self::assertSame(1, $hide1['revision']);

        // Replay same Idempotency-Key -> identical receipt, no duplicate change_sequence
        $hideReplay = $this->actingAs($this->admin)
            ->withHeader('Idempotency-Key', 'adm06-op-1')
            ->postJson('/api/admin/media/'.$pubId.'/hide', ['expected_revision' => 0])
            ->assertOk()
            ->json();
        self::assertSame($hide1['change_sequence'], $hideReplay['change_sequence']);

        // Second operator uses stale expected_revision=0 -> 409 conflict + audit log
        $this->actingAs($this->operator)
            ->withHeader('Idempotency-Key', 'adm05-stale-op')
            ->postJson('/api/admin/media/'.$pubId.'/feature', ['expected_revision' => 0])
            ->assertStatus(409)
            ->assertJson(['error' => 'revision_conflict', 'current_revision' => 1]);

        self::assertTrue(DB::table('system_audit_logs')->where('category', 'editorial')->where('action', 'conflict_409')->exists());

        // Public media & gallery immediately reflect hidden state (cache invalidated!)
        auth()->guard('web')->logout();
        $this->app['auth']->forgetGuards();
        $this->get('/media/'.$pubId.'/wall_1920/1')->assertStatus(404);
        $afterHideGal = $this->getJson('/api/public/gallery/media?limit=24')->assertOk();
        self::assertNotSame($galEtag, (string) $afterHideGal->headers->get('ETag'));
        self::assertSame(0, (int) $afterHideGal->json('total'));
    }

    public function testAdm14WhatsAppDownloadRetryNeverDoubleCountsUsedBytes(): void
    {
        config([
            'aniver.evogo.base_url' => 'https://evogo.test',
            'aniver.evogo.instance_token' => 'tok-e2e',
        ]);
        $jpegBytes = $this->createSyntheticJpegBytes(140, 100);
        $expectedSize = strlen($jpegBytes);

        Http::fake([
            'https://evogo.test/message/downloadmedia' => Http::response([
                'data' => ['base64' => base64_encode($jpegBytes)],
            ], 200),
        ]);

        $encryptedRef = Crypt::encryptString(json_encode([
            'ref' => ['kind' => 'provider_download', 'value' => ['message' => ['imageMessage' => ['mimetype' => 'image/jpeg']]]],
            'fallback' => ['message' => ['imageMessage' => ['mimetype' => 'image/jpeg']]],
        ], JSON_THROW_ON_ERROR));

        $inboxId = DB::table('inbox_messages')->insertGetId([
            'event_id' => $this->event->id,
            'provider' => 'evolution_go',
            'instance_id' => 'inst-e2e',
            'group_id' => '120363000000000001@g.us',
            'message_id' => 'WAMID-ADM14-RETRY',
            'participant' => '5500000000002@s.whatsapp.net',
            'kind' => 'image',
            'media_ref_encrypted' => $encryptedRef,
            'media_ref_expires_at' => now()->addHours(6),
            'received_at' => now(),
            'status' => 'queued',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $sourceId = DB::table('media_sources')->insertGetId([
            'event_id' => $this->event->id,
            'kind' => 'whatsapp',
            'whatsapp_inbox_id' => $inboxId,
            'created_at' => now(),
        ]);
        $mediaId = DB::table('media')->insertGetId([
            'public_id' => '01jfadm14retry000000000001',
            'event_id' => $this->event->id,
            'source_id' => $sourceId,
            'media_type' => 'image',
            'bytes' => 0,
            'storage_key' => 'pending/adm14',
            'processing_status' => 'received',
            'safety_status' => 'pending',
            'active_generation' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('media_editorial')->insert(['media_id' => $mediaId, 'hidden' => false, 'featured' => false, 'revision' => 0, 'updated_at' => now()]);
        DB::table('processing_runs')->insert(['media_id' => $mediaId, 'stage' => 'download', 'generation' => 1, 'state' => 'pending', 'created_at' => now(), 'updated_at' => now()]);

        $job = new DownloadWhatsAppMediaJob($inboxId, $mediaId);
        $job->handle(app(StorageService::class), app(AuditLogService::class));

        self::assertSame($expectedSize, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));

        // Simulate duplicate/retried execution even if media_ref_encrypted was restored and processing_status reverted to queued
        DB::table('inbox_messages')->where('id', $inboxId)->update(['media_ref_encrypted' => $encryptedRef]);
        DB::table('media')->where('id', $mediaId)->update(['processing_status' => 'queued']);
        $job->handle(app(StorageService::class), app(AuditLogService::class));

        // Exact byte accounting preserved — zero double counting!
        self::assertSame($expectedSize, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));
    }

    public function testAdm09Adm15Scale3000ItemsKeysetPaginationAndCache(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $now = now();
        $totalItems = 3000;

        // Bulk seed 3,000 published items cleanly in chunks
        for ($offset = 0; $offset < $totalItems; $offset += 500) {
            $inboxRows = [];
            for ($i = 1; $i <= 500; $i++) {
                $n = $offset + $i;
                $inboxRows[] = [
                    'event_id' => $this->event->id,
                    'provider' => 'evolution_go',
                    'instance_id' => 'inst-e2e',
                    'group_id' => '120363000000000001@g.us',
                    'message_id' => 'SCALE-'.$n,
                    'participant' => '5500000000003@s.whatsapp.net',
                    'sender_name' => 'Convidado '.$n,
                    'kind' => 'image',
                    'received_at' => $now,
                    'status' => 'processed',
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }
            DB::table('inbox_messages')->insert($inboxRows);
        }

        $inboxIds = DB::table('inbox_messages')->where('event_id', $this->event->id)->orderBy('id')->pluck('id')->all();
        foreach (array_chunk($inboxIds, 500) as $chunk) {
            $srcRows = array_map(fn ($iid) => [
                'event_id' => $this->event->id,
                'kind' => 'whatsapp',
                'whatsapp_inbox_id' => $iid,
                'created_at' => $now,
            ], $chunk);
            DB::table('media_sources')->insert($srcRows);
        }

        $srcIds = DB::table('media_sources')->where('event_id', $this->event->id)->orderBy('id')->pluck('id')->all();
        $seq = 0;
        foreach (array_chunk($srcIds, 500) as $chunk) {
            $mediaRows = [];
            foreach ($chunk as $sid) {
                $seq++;
                $mediaRows[] = [
                    'public_id' => sprintf('01scale%019d', $seq),
                    'event_id' => $this->event->id,
                    'source_id' => $sid,
                    'media_type' => 'image',
                    'mime' => 'image/jpeg',
                    'width' => 1600,
                    'height' => 1067,
                    'bytes' => 100000,
                    'storage_key' => 'originals/scale/'.$seq.'.jpg',
                    'processing_status' => 'ready',
                    'safety_status' => 'approved',
                    'first_published_at' => $now,
                    'published_sequence' => $seq,
                    'public_version' => 1,
                    'active_generation' => 1,
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }
            DB::table('media')->insert($mediaRows);
        }

        $mediaIds = DB::table('media')->where('event_id', $this->event->id)->orderBy('id')->pluck('id')->all();
        foreach (array_chunk($mediaIds, 500) as $chunk) {
            $edRows = [];
            $varRows = [];
            foreach ($chunk as $mid) {
                $edRows[] = ['media_id' => $mid, 'hidden' => false, 'featured' => false, 'revision' => 0, 'updated_at' => $now];
                $varRows[] = [
                    'media_id' => $mid,
                    'variant_key' => 'thumb_320',
                    'generation' => 1,
                    'storage_key' => 'variants/scale/'.$mid.'/thumb_320.jpg',
                    'mime' => 'image/jpeg',
                    'width' => 320,
                    'height' => 213,
                    'bytes' => 12000,
                    'checksum_sha256' => str_repeat('a', 64),
                    'confirmed' => true,
                    'created_at' => $now,
                ];
            }
            DB::table('media_editorial')->insert($edRows);
            DB::table('media_variants')->insert($varRows);
        }

        DB::table('event_counters')->where('event_id', $this->event->id)->update([
            'last_published_seq' => $totalItems,
            'last_change_seq' => $totalItems,
        ]);
        app(\App\Modules\Operations\Services\EventCacheService::class)->invalidate((int) $this->event->id, (string) $this->event->slug);

        // ADM09: Admin keyset pagination loads > 60 items across 2 pages of 48 with zero overlap
        $p1 = $this->actingAs($this->admin)->getJson('/api/admin/media?limit=48')->assertOk()->json();
        self::assertCount(48, $p1['items']);
        self::assertTrue($p1['has_more']);
        self::assertNotNull($p1['next_cursor_id']);

        $p2 = $this->actingAs($this->admin)->getJson('/api/admin/media?limit=48&cursor_id='.$p1['next_cursor_id'])->assertOk()->json();
        self::assertCount(48, $p2['items']);
        self::assertEmpty(array_intersect(array_column($p1['items'], 'id'), array_column($p2['items'], 'id')));

        // Admin search hits specific guest out of 3,000 items
        $search = $this->actingAs($this->admin)->getJson('/api/admin/media?q=Convidado%202999')->assertOk()->json();
        self::assertCount(1, $search['items']);
        self::assertSame('Convidado 2999', $search['items'][0]['senderName']);

        // ADM15: Public gallery over 3,000 items returns total=3000, ETag, and 304 conditional hit
        $gal = $this->getJson('/api/public/gallery/media?limit=24')->assertOk();
        self::assertSame(3000, (int) $gal->json('total'));
        self::assertCount(24, $gal->json('items'));
        $this->withHeader('If-None-Match', (string) $gal->headers->get('ETag'))
            ->get('/api/public/gallery/media?limit=24')
            ->assertStatus(304);
    }

    public function test_branding_api_enforces_rbac_privacy_and_updates_public_manifest(): void
    {
        // Anonymous cannot read or write branding
        $this->getJson('/api/admin/event/branding')->assertStatus(401);
        $this->patchJson('/api/admin/event/branding', ['title' => 'Nope'])->assertStatus(401);

        // Operator can read branding, cannot edit
        $this->actingAs($this->operator)->getJson('/api/admin/event/branding')->assertOk();
        $this->actingAs($this->operator)->patchJson('/api/admin/event/branding', ['title' => 'Nope'])->assertStatus(403);

        // Admin updates branding with synthetic honorees + private venue address
        $res = $this->actingAs($this->admin)->patchJson('/api/admin/event/branding', [
            'title' => 'Festa Teste Royal Duo',
            'honorees' => [
                ['name' => 'Pessoa Um', 'age' => 60, 'accent' => 'navy'],
                ['name' => 'Pessoa Dois', 'age' => 14, 'accent' => 'wine'],
            ],
            'starts_at' => '2026-12-20T19:00:00-03:00',
            'venue_name' => 'Salão Exemplo',
            'venue_address' => 'Rua Privada Secreta 999',
            'show_date' => true,
            'show_venue' => false,
            'wall_show_venue' => false,
            'wall_show_qr' => true,
        ])->assertOk()->json('branding');

        self::assertGreaterThan(0, (int) $res['branding_revision']);
        self::assertSame('Pessoa Um', $res['honorees'][0]['name']);
        self::assertSame(60, $res['honorees'][0]['age']);

        // Public manifest exposes honorees + date + QR flag, NEVER private address or venue when show_venue=false
        $manifest = $this->getJson('/api/public/manifest')->assertOk();
        $raw = (string) $manifest->getContent();
        self::assertStringContainsString('Pessoa Um', $raw);
        self::assertStringNotContainsString('Rua Privada Secreta 999', $raw);
        self::assertNull($manifest->json('event.venueName'));
        self::assertTrue((bool) $manifest->json('event.presentation.wallShowQr'));

        // Audit log recorded branding.updated
        self::assertDatabaseHas('system_audit_logs', [
            'category' => 'branding',
            'action' => 'updated',
        ]);
    }

    public function test_reconciler_does_not_duplicate_active_batch_backlog_and_syncs_batch_state(): void
    {
        // Create batch + 1 manual file + 1 pending processing_run aged 5 min
        $batchId = DB::table('upload_batches')->insertGetId([
            'public_id' => '01batchtest000000000000001',
            'event_id' => $this->event->id,
            'actor_id' => $this->admin->id,
            'operation_id' => 'op-reconcile-guard',
            'policy' => 'auto_publish',
            'state' => 'uploading',
            'declared_files' => 1,
            'declared_bytes' => 1024,
            'created_at' => now()->subMinutes(5),
            'updated_at' => now()->subMinutes(5),
        ]);
        $fileId = DB::table('upload_files')->insertGetId([
            'public_id' => '01filetest0000000000000001',
            'batch_id' => $batchId,
            'event_id' => $this->event->id,
            'actor_id' => $this->admin->id,
            'client_file_id' => 'cf-1',
            'original_name_private' => 'CAM_001.JPG',
            'declared_kind' => 'image',
            'declared_mime' => 'image/jpeg',
            'declared_bytes' => 1024,
            'received_bytes' => 1024,
            'state' => 'received',
            'expires_at' => now()->addHour(),
            'created_at' => now()->subMinutes(5),
            'updated_at' => now()->subMinutes(5),
        ]);
        $sourceId = DB::table('media_sources')->insertGetId([
            'event_id' => $this->event->id,
            'kind' => 'manual',
            'upload_file_id' => $fileId,
            'created_at' => now()->subMinutes(5),
        ]);
        $mediaId = DB::table('media')->insertGetId([
            'public_id' => '01mediaguard00000000000001',
            'event_id' => $this->event->id,
            'source_id' => $sourceId,
            'media_type' => 'image',
            'mime' => 'image/jpeg',
            'bytes' => 1024,
            'storage_key' => 'originals/1/guard.jpg',
            'checksum_sha256' => str_repeat('b', 64),
            'processing_status' => 'queued',
            'safety_status' => 'pending',
            'active_generation' => 1,
            'created_at' => now()->subMinutes(5),
            'updated_at' => now()->subMinutes(5),
        ]);
        DB::table('processing_runs')->insert([
            'media_id' => $mediaId,
            'stage' => 'process',
            'generation' => 1,
            'state' => 'pending',
            'attempts' => 0,
            'fencing_token' => 0,
            'created_at' => now()->subMinutes(5),
            'updated_at' => now()->subMinutes(5),
        ]);

        // Simulate active backlog in Redis `manual-photo` queue
        \Illuminate\Support\Facades\Redis::connection('default')->rpush('queues:manual-photo', '{"dummy":true}');
        try {
            $stats = app(\App\Modules\Publication\Services\ReconcilerService::class)->runOnce();
            self::assertSame(0, (int) $stats['recovered_runs'], 'Reconciler must NOT duplicate pending runs while queue has active backlog (<15 min)');
        } finally {
            \Illuminate\Support\Facades\Redis::connection('default')->del('queues:manual-photo');
        }

        // Batch state transitions cleanly from uploading -> completed when file publishes
        DB::table('upload_files')->where('id', $fileId)->update(['state' => 'published']);
        \App\Modules\Upload\Services\UploadService::syncBatchState($batchId);
        self::assertSame('completed', DB::table('upload_batches')->where('id', $batchId)->value('state'));
    }

    public function testPhase11And12PostCommitRedisFailureRecoveredForDownloadAndProcess(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $jpegBytes = $this->createSyntheticJpegBytes(200, 150);

        config([
            'aniver.evogo.base_url' => 'https://evogo.test',
            'aniver.evogo.instance_token' => 'tok-e2e',
            'aniver.reconciler.pending_grace_seconds' => 0,
            'aniver.failpoints.dispatch_queue' => 'inbound',
        ]);

        Http::fake([
            'https://evogo.test/message/downloadmedia' => Http::response([
                'data' => ['base64' => base64_encode($jpegBytes)],
            ], 200),
        ]);

        // 1. Webhook commits DB + processing_runs(download), then Redis dispatch to `inbound` fails
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-CRASH-DL-01',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999997777@s.whatsapp.net',
                    'PushName' => 'Convidado Crash',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg'],
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        $media = DB::table('media')->first();
        self::assertNotNull($media);
        self::assertSame('received', $media->processing_status);
        self::assertDatabaseHas('processing_runs', [
            'media_id' => $media->id,
            'stage' => 'download',
            'state' => 'pending',
        ]);
        self::assertDatabaseHas('system_audit_logs', [
            'category' => 'download',
            'action' => 'dispatch_deferred',
        ]);

        // 2. Now simulate failure right after download commit (blocking `whatsapp-photo` dispatch)
        config(['aniver.failpoints.dispatch_queue' => 'whatsapp-photo']);
        $stats1 = app(ReconcilerService::class)->runOnce();
        self::assertSame(1, (int) $stats1['recovered_downloads']);

        // Download succeeded AND transactionally persisted processing_runs(stage='process', state='pending')!
        self::assertDatabaseHas('processing_runs', [
            'media_id' => $media->id,
            'stage' => 'download',
            'state' => 'succeeded',
        ]);
        self::assertDatabaseHas('processing_runs', [
            'media_id' => $media->id,
            'stage' => 'process',
            'state' => 'pending',
        ]);
        self::assertSame('queued', DB::table('media')->where('id', $media->id)->value('processing_status'));

        // 3. Redis recovers -> reconciler picks up pending `process` run and publishes media!
        config(['aniver.failpoints.dispatch_queue' => '']);
        $stats2 = app(ReconcilerService::class)->runOnce();
        self::assertGreaterThanOrEqual(1, (int) $stats2['recovered_runs']);

        $finalMedia = DB::table('media')->where('id', $media->id)->first();
        self::assertSame('ready', $finalMedia->processing_status);
        self::assertSame(1, (int) $finalMedia->published_sequence);
        self::assertSame('processed', DB::table('inbox_messages')->where('message_id', 'WAMID-CRASH-DL-01')->value('status'));
    }

    public function testPhase13StageFailureIsolationNeverRevertsReadyMedia(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $jpegBytes = $this->createSyntheticJpegBytes(180, 140);

        config([
            'aniver.evogo.base_url' => 'https://evogo.test',
            'aniver.evogo.dry_run' => false,
            'aniver.evogo.processing_reaction_enabled' => false,
            'aniver.evogo.reaction_enabled' => true,
            'aniver.evogo.reaction_emoji' => '📸',
            'aniver.failpoints.dispatch_queue' => 'realtime,reaction',
        ]);

        Http::fake([
            'https://evogo.test/message/react' => Http::response(['data' => ['Info' => ['ID' => 'REACT-ISO-1']]], 200),
        ]);

        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-ISO-01',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999996666@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg'],
                    'base64' => base64_encode($jpegBytes),
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        // Even though realtime AND reaction Redis dispatches failed, media MUST stay ready & published!
        $media = DB::table('media')->first();
        self::assertNotNull($media);
        self::assertSame('ready', $media->processing_status);
        self::assertSame(1, (int) $media->published_sequence);
        self::assertSame('succeeded', DB::table('processing_runs')->where('media_id', $media->id)->where('stage', 'process')->value('state'));
        self::assertSame('pending', DB::table('outbox')->where('event_id', $this->event->id)->value('state'));
        self::assertSame('pending', DB::table('reaction_intents')->where('purpose', 'published_reaction')->value('state'));

        // Age reaction_intents slightly so reconciler picks it up after Redis recovers
        DB::table('reaction_intents')->update(['updated_at' => now()->subMinutes(2)]);
        config(['aniver.failpoints.dispatch_queue' => '']);

        $stats = app(ReconcilerService::class)->runOnce();
        self::assertGreaterThanOrEqual(1, (int) $stats['dispatched_outbox']);
        self::assertGreaterThanOrEqual(1, (int) $stats['dispatched_reactions']);
        self::assertSame('sent', DB::table('outbox')->where('event_id', $this->event->id)->value('state'));
        self::assertSame('sent', DB::table('reaction_intents')->where('purpose', 'published_reaction')->value('state'));
    }

    public function testPhase14WorkerFencingPerAttemptPathsAndConditionalUpdates(): void
    {
        $storage = app(StorageService::class);
        $k1 = $storage->variantKey($this->event->id, '01fence0000000000000000001', 1, 'wall_1920', 'jpg', 1);
        $k2 = $storage->variantKey($this->event->id, '01fence0000000000000000001', 1, 'wall_1920', 'jpg', 2);
        self::assertNotSame($k1, $k2);
        self::assertStringContainsString('/g1/f1/wall_1920.jpg', $k1);
        self::assertStringContainsString('/g1/f2/wall_1920.jpg', $k2);

        $o1 = $storage->originalKey($this->event->id, '01fence0000000000000000001', 'jpg', 1);
        $o2 = $storage->originalKey($this->event->id, '01fence0000000000000000001', 'jpg', 2);
        self::assertNotSame($o1, $o2);

        // Verify per-attempt files written by ProcessMediaJob include fencing directory and deliver over HTTP
        $this->event->update(['access_mode' => 'public_link']);
        $jpegBytes = $this->createSyntheticJpegBytes(160, 120);
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-FENCE-01',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999995555@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg'],
                    'base64' => base64_encode($jpegBytes),
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        $media = DB::table('media')->first();
        $variant = DB::table('media_variants')
            ->where('media_id', $media->id)
            ->where('variant_key', 'wall_1920')
            ->first();
        self::assertNotNull($variant);
        self::assertStringContainsString('/g1/f1/wall_1920.jpg', (string) $variant->storage_key);
        $this->get('/media/'.$media->public_id.'/wall_1920/1')->assertOk();

        // Deleting a stale attempt directory (f99) never touches winning attempt f1
        $staleTmp = $storage->absolutePath('tmp/stale_f99.jpg');
        $storage->ensureDirFor($staleTmp);
        file_put_contents($staleTmp, $jpegBytes);
        $storage->atomicMoveIntoStorage($staleTmp, $storage->variantKey($this->event->id, (string) $media->public_id, 1, 'wall_1920', 'jpg', 99));
        $storage->deleteAttemptVariants($this->event->id, (string) $media->public_id, 1, 99);
        self::assertFileDoesNotExist($storage->absolutePath($storage->variantKey($this->event->id, (string) $media->public_id, 1, 'wall_1920', 'jpg', 99)));
        self::assertFileExists($storage->absolutePath((string) $variant->storage_key));
    }

    public function testPhase19WhatsAppQuotaTusAuthAndCancelFinalizeRace(): void
    {
        $jpegBytes = $this->createSyntheticJpegBytes(180, 140);
        $size = strlen($jpegBytes);

        // 1. WhatsApp inline quota enforcement
        $this->event->update(['quota_bytes' => 100, 'used_bytes' => 50]);
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-QUOTA-INLINE-1',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999994444@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg'],
                    'base64' => base64_encode($jpegBytes),
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])
            ->assertOk()
            ->assertJson(['ok' => true, 'decision' => 'quota_exceeded']);

        self::assertSame(0, DB::table('media')->count());
        self::assertSame(50, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));
        self::assertSame('quota_exceeded', DB::table('inbox_messages')->where('message_id', 'WAMID-QUOTA-INLINE-1')->value('error_code'));

        // Restore generous quota for TUS tests
        $this->event->update(['quota_bytes' => 100 * 1024 * 1024, 'used_bytes' => 0]);

        // 2. TUS hook MUST fail closed when hook_secret is empty
        config(['aniver.tus.hook_secret' => '']);
        $this->postJson('/api/internal/tus/hooks', ['Type' => 'pre-create'])
            ->assertOk()
            ->assertJsonPath('RejectUpload', true)
            ->assertJsonPath('HTTPResponse.StatusCode', 401);
        config(['aniver.tus.hook_secret' => 'test-tus-secret']);

        // 3. TUS transport auth_request rejects unauthenticated PATCH/HEAD/DELETE and cross-file token reuse
        $this->withHeaders([
            'X-Original-Method' => 'PATCH',
            'X-Original-URI' => '/api/admin/uploads/tus/01fake00000000000000000001',
        ])->get('/api/internal/tus/auth')->assertStatus(401);

        $this->actingAs($this->operator);
        $batch = $this->postJson('/api/admin/uploads/batches', ['operation_id' => 'op-p19'])
            ->assertStatus(201)
            ->json('batch');
        $reg = $this->postJson('/api/admin/uploads/batches/'.$batch['id'].'/files', [
            'files' => [[
                'client_file_id' => 'cf-race-1',
                'name' => 'race.jpg',
                'kind' => 'image',
                'bytes' => $size,
            ]],
        ])->assertStatus(201)->json('accepted.0');

        // Valid upload token allows PATCH for its own file ID, rejects mismatched file ID
        auth()->guard('web')->logout();
        $this->app['auth']->forgetGuards();
        $this->withHeaders([
            'X-Original-Method' => 'PATCH',
            'X-Original-URI' => '/api/admin/uploads/tus/'.$reg['id'],
            'X-Aniver-Upload-Token' => $reg['upload_token'],
        ])->get('/api/internal/tus/auth')->assertStatus(204);

        $this->withHeaders([
            'X-Original-Method' => 'DELETE',
            'X-Original-URI' => '/api/admin/uploads/tus/01other0000000000000000001',
            'X-Aniver-Upload-Token' => $reg['upload_token'],
        ])->get('/api/internal/tus/auth')->assertStatus(403);

        // 4. Cancel vs Finalize race: once canceled, finalizeUploadedFile MUST NOT create media or double-release quota
        $this->actingAs($this->operator)
            ->deleteJson('/api/admin/uploads/files/'.$reg['id'])
            ->assertOk()
            ->assertJson(['state' => 'canceled']);
        // Duplicate cancel is idempotent and preserves used_bytes = 0
        $this->actingAs($this->operator)
            ->deleteJson('/api/admin/uploads/files/'.$reg['id'])
            ->assertOk();
        self::assertSame(0, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));

        // Token for canceled file is rejected at transport auth (403)
        auth()->guard('web')->logout();
        $this->app['auth']->forgetGuards();
        $this->withHeaders([
            'X-Original-Method' => 'PATCH',
            'X-Original-URI' => '/api/admin/uploads/tus/'.$reg['id'],
            'X-Aniver-Upload-Token' => $reg['upload_token'],
        ])->get('/api/internal/tus/auth')->assertStatus(403);

        // Spool arrives late after cancel -> finalizeUploadedFile aborts cleanly without publishing
        $spoolAbs = $this->storageRoot.'/spool/tus/'.$reg['id'];
        @mkdir(dirname($spoolAbs), 0770, true);
        file_put_contents($spoolAbs, $jpegBytes);
        $res = app(\App\Modules\Upload\Services\UploadService::class)->finalizeUploadedFile($reg['id'], $spoolAbs, $reg['id']);
        self::assertSame('canceled', $res['state']);
        self::assertTrue((bool) ($res['canceled'] ?? false));
        self::assertSame(0, DB::table('media')->count());
        self::assertFileDoesNotExist($spoolAbs);
    }

    public function testPhase25And26CacheStaleRepopulationGuardAndEditorialVsAssetVersion(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $jpegBytes = $this->createSyntheticJpegBytes(180, 140);

        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-CACHE-25-1',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999993333@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => [
                    'imageMessage' => ['mimetype' => 'image/jpeg'],
                    'base64' => base64_encode($jpegBytes),
                ],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        $before = $this->getJson('/api/public/gallery/media?limit=24')->assertOk()->json('items.0');
        self::assertNotNull($before);
        self::assertStringNotContainsString('?v=', (string) $before['src']);
        self::assertStringNotContainsString('?v=', (string) $before['wallSrc']);

        // Feature toggles wall-only exclusive mode: removes from public gallery, keeps file URLs & assetVersion unchanged on wall
        $this->actingAs($this->admin)
            ->postJson('/api/admin/media/'.$before['id'].'/feature', ['expected_revision' => 0])
            ->assertOk();

        $galAfterFeature = $this->getJson('/api/public/gallery/media?limit=24')->assertOk()->json('items');
        self::assertNotContains($before['id'], array_column($galAfterFeature, 'id'));

        $wallItems = $this->getJson('/api/public/wall/state')->assertOk()->json('items');
        $afterWall = collect($wallItems)->firstWhere('id', $before['id']);
        self::assertNotNull($afterWall);
        self::assertTrue((bool) ($afterWall['wallOnly'] ?? false));
        self::assertGreaterThan((int) $before['version'], (int) $afterWall['version']);
        self::assertSame($before['assetVersion'], $afterWall['assetVersion']);
        self::assertSame($before['src'], $afterWall['src']);
        self::assertSame($before['wallSrc'], $afterWall['wallSrc']);

        // Unfeature returns the media to public gallery while STILL preserving assetVersion and file URLs
        $this->actingAs($this->admin)
            ->postJson('/api/admin/media/'.$before['id'].'/unfeature', ['expected_revision' => 1])
            ->assertOk();

        $after = $this->getJson('/api/public/gallery/media?limit=24')->assertOk()->json('items.0');
        self::assertSame($before['id'], $after['id']);
        self::assertGreaterThan((int) $afterWall['version'], (int) $after['version']);
        self::assertSame($before['assetVersion'], $after['assetVersion']);
        self::assertSame($before['src'], $after['src']);
        self::assertSame($before['wallSrc'], $after['wallSrc']);

        // Phase 2.6: Test EventCacheService stale-repopulation guard on BOTH array cache and real Redis Lua CAS
        $cacheSvc = app(\App\Modules\Operations\Services\EventCacheService::class);
        $slug = (string) $this->event->slug;
        $prevDriver = (string) config('cache.default');

        foreach (array_unique([$prevDriver, 'redis']) as $driver) {
            config(['cache.default' => $driver]);
            $cacheSvc->invalidate((int) $this->event->id, $slug);

            // Reader A starts before mutation and observes epochBefore + wm=2
            $epochBefore = $cacheSvc->epochForSlug($slug);
            $staleMeta = [
                'id' => $this->event->id,
                'slug' => $slug,
                'name' => $this->event->name,
                'state' => $this->event->state,
                'access_mode' => 'public_link',
                'branding_revision' => 0,
                'theme_json' => [],
                'wm' => 2,
                'wall_rev' => 1,
                'pres_rev' => 0,
            ];

            // Concurrent Writer B commits wm=3 + invalidates BEFORE Reader A writes back
            $cacheSvc->invalidate((int) $this->event->id, $slug);

            // Reader A's delayed write MUST be rejected!
            $wroteStale = $cacheSvc->writeMetaIfFresh("ev_meta_v3:{$slug}", "ev_epoch:{$slug}", $epochBefore, $staleMeta, 60);
            self::assertFalse($wroteStale, "Stale cache repopulation must be rejected on driver={$driver}");

            // Even on same epoch, older wm MUST NOT overwrite newer cached wm
            $freshEpoch = $cacheSvc->epochForSlug($slug);
            $freshMeta = array_merge($staleMeta, ['wm' => 5]);
            self::assertTrue($cacheSvc->writeMetaIfFresh("ev_meta_v3:{$slug}", "ev_epoch:{$slug}", $freshEpoch, $freshMeta, 60));
            self::assertFalse($cacheSvc->writeMetaIfFresh("ev_meta_v3:{$slug}", "ev_epoch:{$slug}", $freshEpoch, $staleMeta, 60));
            $readBack = $cacheSvc->currentMeta();
            self::assertSame(5, (int) ($readBack['wm'] ?? 0));

            // Stale JSON page write-back is also rejected after invalidation
            $pageEpoch = $cacheSvc->epochForSlug($slug);
            $cacheSvc->invalidate((int) $this->event->id, $slug);
            self::assertFalse($cacheSvc->putRawIfFresh('g_media_json:test_stale', $slug, $pageEpoch, '{"stale":true}', 60));
        }

        config(['cache.default' => $prevDriver]);
    }

    public function testPhase27VerticalVideoPreservesRemuxAndTranscodesRotatedPortraitAt720x1280(): void
    {
        $ffmpeg = (string) config('aniver.media.ffmpeg_bin', 'ffmpeg');
        $check = new \Symfony\Component\Process\Process([$ffmpeg, '-version']);
        $check->run();
        if (!$check->isSuccessful()) {
            $this->markTestSkipped('FFmpeg not installed in local environment.');
        }

        $vp = app(\App\Modules\Processing\Services\VideoProcessor::class);
        $tmpDir = $this->storageRoot.'/vid_test';
        @mkdir($tmpDir, 0770, true);

        // 1. Compatible vertical 1080x1920 H.264/yuv420p/AAC (rotation=0) -> MUST remux losslessly at 1080x1920
        $verticalRemuxSrc = $tmpDir.'/vertical_remux.mp4';
        $p1 = new \Symfony\Component\Process\Process([
            $ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
            '-f', 'lavfi', '-i', 'color=c=navy:s=1080x1920:d=1.2:r=24',
            '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
            '-t', '1.2',
            '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
            '-c:a', 'aac', '-b:a', '96k',
            $verticalRemuxSrc,
        ]);
        $p1->run();
        self::assertTrue($p1->isSuccessful(), 'Failed generating vertical remux fixture: '.$p1->getErrorOutput());

        $resRemux = $vp->process($verticalRemuxSrc, $this->event->id, '01vidremux0000000000000001', 1, 1);
        self::assertTrue((bool) ($resRemux['remuxed'] ?? false), 'Compatible vertical H.264/AAC must remux without transcoding');
        self::assertSame(1080, $resRemux['width']);
        self::assertSame(1920, $resRemux['height']);

        // 2. Vertical smartphone video needing transcode (1080x1920 yuv422p + rotated displaymatrix 90deg)
        // MUST transcode to 720x1280 portrait (NEVER crushed to 406x720!)
        $verticalBaseSrc = $tmpDir.'/vertical_base.mp4';
        $verticalRotSrc = $tmpDir.'/vertical_rotated.mp4';
        $p2a = new \Symfony\Component\Process\Process([
            $ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
            '-f', 'lavfi', '-i', 'color=c=maroon:s=1920x1080:d=1.2:r=24',
            '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
            '-t', '1.2',
            '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
            '-c:a', 'aac', '-b:a', '96k',
            $verticalBaseSrc,
        ]);
        $p2a->run();
        self::assertTrue($p2a->isSuccessful(), 'Failed generating landscape base fixture: '.$p2a->getErrorOutput());

        // Apply displaymatrix rotation tag in remux pass (compatible across FFmpeg 5/6/7)
        $p2b = new \Symfony\Component\Process\Process([
            $ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
            '-display_rotation:v:0', '90',
            '-i', $verticalBaseSrc,
            '-c', 'copy',
            $verticalRotSrc,
        ]);
        $p2b->run();
        if (!$p2b->isSuccessful() || ($vp->probe($verticalRotSrc)['rotation'] ?? 0) === 0) {
            // Fallback for older FFmpeg without -display_rotation: use -metadata:s:v:0 rotate=90 on copy pass
            $p2c = new \Symfony\Component\Process\Process([
                $ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
                '-i', $verticalBaseSrc,
                '-c', 'copy',
                '-metadata:s:v:0', 'rotate=90',
                $verticalRotSrc,
            ]);
            $p2c->run();
            self::assertTrue($p2c->isSuccessful(), 'Failed applying rotation metadata: '.$p2c->getErrorOutput());
        }

        $rotProbe = $vp->probe($verticalRotSrc);
        self::assertSame(90, $rotProbe['rotation'], 'Fixture must expose 90-degree rotation');
        self::assertSame(1080, $rotProbe['width']);
        self::assertSame(1920, $rotProbe['height']);

        $resRot = $vp->process($verticalRotSrc, $this->event->id, '01vidrot000000000000000001', 1, 1);
        self::assertFalse((bool) ($resRot['remuxed'] ?? true), 'Rotated video must transcode to bake orientation');
        self::assertSame(720, $resRot['width'], 'Portrait transcode width must be 720, not crushed to 406');
        self::assertSame(1280, $resRot['height'], 'Portrait transcode height must be 1280');
        $byKey = [];
        foreach ($resRot['variants'] as $v) {
            $byKey[$v['variant_key']] = $v;
        }
        self::assertArrayHasKey('poster_960', $byKey);
        self::assertGreaterThan($byKey['poster_960']['width'], $byKey['poster_960']['height'], 'Portrait video poster must be portrait');
    }

    public function testPhase31To35AttributionIsoTimestampsAndUnifiedCounters(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        config(['aniver.evogo.allow_from_me' => true]);
        $jpegBytes = $this->createSyntheticJpegBytes(180, 120);
        $b64 = base64_encode($jpegBytes);

        // 1. Participant without PushName -> masked senderTag, participant role, groupContext
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-P3-ANON',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999993954@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => false,
                ],
                'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg'], 'base64' => $b64],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        // 2. Connected phone own account (IsFromMe=true)
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-P3-OWN',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999991111@s.whatsapp.net',
                    'PushName' => 'Celular Festa',
                    'IsGroup' => true,
                    'IsFromMe' => true,
                ],
                'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg'], 'base64' => $b64],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        // 3. Unpublished featured item MUST NOT inflate admin featured counter or featured tab!
        $inbox3 = DB::table('inbox_messages')->insertGetId([
            'event_id' => $this->event->id,
            'provider' => 'evolution_go',
            'instance_id' => 'inst-e2e',
            'group_id' => '120363000000000001@g.us',
            'message_id' => 'WAMID-P3-UNPUB',
            'participant' => '5548999992222@s.whatsapp.net',
            'kind' => 'image',
            'received_at' => now(),
            'status' => 'queued',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $src3 = DB::table('media_sources')->insertGetId([
            'event_id' => $this->event->id,
            'kind' => 'whatsapp',
            'whatsapp_inbox_id' => $inbox3,
            'created_at' => now(),
        ]);
        $unpubId = DB::table('media')->insertGetId([
            'public_id' => '01unpubfeat000000000000001',
            'event_id' => $this->event->id,
            'source_id' => $src3,
            'media_type' => 'image',
            'storage_key' => 'pending/unpub',
            'processing_status' => 'queued',
            'safety_status' => 'pending',
            'active_generation' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('media_editorial')->insert([
            'media_id' => $unpubId,
            'hidden' => false,
            'featured' => true,
            'feature_sequence' => 999,
            'revision' => 0,
            'updated_at' => now(),
        ]);

        // Feature one published item
        $pubMedia = DB::table('media')->whereNotNull('published_sequence')->orderBy('id')->first();
        $this->actingAs($this->admin)
            ->postJson('/api/admin/media/'.$pubMedia->public_id.'/feature', ['expected_revision' => 0])
            ->assertOk();

        // Verify admin attribution + strict RFC3339 timestamps (T separator) + zero raw phone leak in public
        $adminItems = $this->actingAs($this->admin)->getJson('/api/admin/media?tab=all')->assertOk()->json('items');
        $adminItems = array_values(array_filter($adminItems, static fn ($it) => !empty($it['publishedAt'])));
        self::assertCount(2, $adminItems);
        $byRole = [];
        foreach ($adminItems as $it) {
            $byRole[$it['senderRole']] = $it;
            self::assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/', (string) $it['timestamps']['receivedAt']);
            self::assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/', (string) $it['publishedAt']);
        }
        self::assertArrayHasKey('participant', $byRole);
        self::assertSame('••3954', $byRole['participant']['senderTag']);
        self::assertSame('Grupo autorizado', $byRole['participant']['groupContext']);
        self::assertArrayHasKey('own_account', $byRole);
        self::assertTrue((bool) $byRole['own_account']['senderFromMe']);

        // Verify unified counters match 1:1 across Diagnostics, Admin featured tab, Public gallery, and Public changes!
        $diag = $this->actingAs($this->admin)->getJson('/api/admin/diagnostics')->assertOk()->json('media');
        $adminFeat = $this->actingAs($this->admin)->getJson('/api/admin/media?tab=featured')->assertOk()->json('items');
        $pubGal = $this->getJson('/api/public/gallery/media?limit=24')->assertOk()->json();
        $pubChanges = $this->getJson('/api/public/changes?after=0&limit=50')->assertOk()->json();

        self::assertSame(1, (int) $diag['published']);
        self::assertSame(1, (int) $diag['featured'], 'Unpublished featured item must NOT be counted');
        self::assertCount(1, $adminFeat);
        self::assertSame(1, (int) $pubGal['total']);
        self::assertSame(1, (int) $pubGal['counts']['all']);
        self::assertSame(0, (int) $pubGal['counts']['featured']);
        self::assertSame(1, (int) $pubChanges['counts']['all']);
        self::assertSame(0, (int) $pubChanges['counts']['featured']);
        self::assertNotContains($pubMedia->public_id, array_column($pubGal['items'], 'id'));
        self::assertSame([], $this->getJson('/api/public/gallery/featured')->assertOk()->json('items'));
        $wall = $this->getJson('/api/public/wall/state')->assertOk()->json('items');
        self::assertContains($pubMedia->public_id, array_column($wall, 'id'));
        foreach ($pubChanges['changes'] as $change) {
            if ($change['public_id'] === $pubMedia->public_id) self::assertSame('remove', $change['operation']);
        }
        $wallChanges = $this->getJson('/api/public/changes?audience=wall&after=0')->assertOk()->json('changes');
        self::assertContains($pubMedia->public_id, array_column(array_filter($wallChanges, fn ($c) => $c['operation'] === 'upsert'), 'public_id'));

        // Public projection NEVER leaks senderTag, groupContext, or phone
        $pubRaw = json_encode($pubGal);
        self::assertStringNotContainsString('3954', (string) $pubRaw);
        self::assertStringNotContainsString('Celular Festa', (string) $pubRaw);
        self::assertStringNotContainsString('Grupo autorizado', (string) $pubRaw);

        // Audit logs include operator username + strict ISO-8601 created_at
        $auditRes = $this->actingAs($this->admin)->getJson('/api/admin/audit-logs?category=editorial')->assertOk()->json('logs');
        self::assertNotEmpty($auditRes);
        self::assertSame('admin_e2e', $auditRes[0]['actor_username']);
        self::assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/', (string) $auditRes[0]['created_at']);
    }

    public function testPhase36ShowNowWallCommandAndBulkModeration(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $jpegBytes = $this->createSyntheticJpegBytes(160, 120);
        $b64 = base64_encode($jpegBytes);

        for ($i = 1; $i <= 3; $i++) {
            $this->postJson('/api/webhooks/evolution-go', [
                'event' => 'Message',
                'instanceId' => 'inst-e2e',
                'instanceToken' => 'tok-e2e',
                'data' => [
                    'Info' => [
                        'ID' => 'WAMID-P36-'.$i,
                        'Chat' => '120363000000000001@g.us',
                        'Sender' => '554899999000'.$i.'@s.whatsapp.net',
                        'IsGroup' => true,
                        'IsFromMe' => false,
                    ],
                    'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg'], 'base64' => $b64],
                ],
            ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        }

        $ids = DB::table('media')->orderBy('id')->pluck('public_id')->all();
        self::assertCount(3, $ids);

        // 1. show_now succeeds (202) for published visible media
        $this->actingAs($this->admin)
            ->postJson('/api/admin/wall/commands', [
                'command_id' => 'cmd-show-now-1',
                'player_id' => 'tv-main',
                'action' => 'show_now',
                'payload' => ['media_id' => $ids[0]],
            ])
            ->assertStatus(202)
            ->assertJsonPath('command.action', 'show_now');

        // 2. Bulk hide 2 items via EditorialService with deterministic idempotency
        $bulkHide = $this->actingAs($this->admin)
            ->withHeader('Idempotency-Key', 'bulk-op-hide-1')
            ->postJson('/api/admin/media/bulk', [
                'media_ids' => [$ids[0], $ids[1]],
                'action' => 'hide',
            ])
            ->assertOk()
            ->json();
        self::assertTrue((bool) $bulkHide['ok']);
        self::assertCount(2, $bulkHide['succeeded']);
        self::assertSame(1, (int) $this->getJson('/api/public/gallery/media?limit=24')->assertOk()->json('total'));

        // Replaying same Idempotency-Key is idempotent
        $bulkReplay = $this->actingAs($this->admin)
            ->withHeader('Idempotency-Key', 'bulk-op-hide-1')
            ->postJson('/api/admin/media/bulk', [
                'media_ids' => [$ids[0], $ids[1]],
                'action' => 'hide',
            ])
            ->assertOk()
            ->json();
        self::assertSame($bulkHide['succeeded'][0]['change_sequence'], $bulkReplay['succeeded'][0]['change_sequence']);

        // 3. show_now MUST reject hidden media (422 fail-closed!)
        $this->actingAs($this->admin)
            ->postJson('/api/admin/wall/commands', [
                'command_id' => 'cmd-show-now-hidden',
                'player_id' => 'tv-main',
                'action' => 'show_now',
                'payload' => ['media_id' => $ids[0]],
            ])
            ->assertStatus(422)
            ->assertJson(['error' => 'media_not_eligible_for_wall']);

        // 4. Bulk restore brings both back cleanly
        $this->actingAs($this->admin)
            ->withHeader('Idempotency-Key', 'bulk-op-restore-1')
            ->postJson('/api/admin/media/bulk', [
                'media_ids' => [$ids[0], $ids[1]],
                'action' => 'restore',
            ])
            ->assertOk()
            ->assertJson(['ok' => true]);
        self::assertSame(3, (int) $this->getJson('/api/public/gallery/media?limit=24')->assertOk()->json('total'));
    }

    public function testV18PermanentDeletionRequiresAdminConfirmationAndPurgesOnlyTarget(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $b64 = base64_encode($this->createSyntheticJpegBytes(160, 120));
        foreach ([1, 2] as $n) {
            $this->postJson('/api/webhooks/evolution-go', [
                'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
                'data' => [
                    'Info' => ['ID' => 'WAMID-V18-'.$n, 'Chat' => '120363000000000001@g.us',
                        'Sender' => '5548999990001@s.whatsapp.net', 'IsGroup' => true, 'IsFromMe' => false],
                    'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg'], 'base64' => $b64],
                ],
            ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        }
        $rows = DB::table('media')->orderBy('id')->get();
        $target = $rows[0];
        $neighbor = $rows[1];
        $url = '/api/admin/media/'.$target->public_id;
        $storage = app(StorageService::class);
        $before = (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes');
        self::assertFileExists($storage->absolutePath($target->storage_key));

        // Queue a pending show_now wall command for target to verify cancellation on delete
        DB::table('wall_commands')->insert([
            'event_id' => $this->event->id,
            'command_id' => 'cmd-v18-del-target',
            'player_id' => 'tv-main',
            'actor_id' => $this->admin->id,
            'action' => 'show_now',
            'payload_json' => json_encode(['media_id' => $target->public_id]),
            'status' => 'accepted',
            'expires_at' => now()->addMinutes(5),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Security, RBAC, confirmation, and optimistic locking (CAS)
        $this->deleteJson($url, ['confirm' => true, 'expected_revision' => 0])->assertStatus(401);
        $this->actingAs($this->operator)->deleteJson($url, ['confirm' => true, 'expected_revision' => 0])->assertStatus(403);
        $this->actingAs($this->admin)->deleteJson($url, ['expected_revision' => 0])->assertStatus(422);
        $this->deleteJson($url, ['confirm' => true, 'expected_revision' => 99])->assertStatus(409);

        // Confirmed delete + idempotent replay
        $this->deleteJson($url, ['confirm' => true, 'expected_revision' => 0], ['Idempotency-Key' => 'v18-delete'])
            ->assertOk()->assertJsonPath('deleted', true);
        $this->deleteJson($url, ['confirm' => true, 'expected_revision' => 0], ['Idempotency-Key' => 'v18-delete'])
            ->assertOk()->assertJsonPath('deleted', true);

        // Immediate revocation across admin, gallery, wall, delivery, and pending wall commands
        $this->getJson($url)->assertStatus(404);
        $this->postJson($url.'/restore')->assertStatus(404);
        $this->get('/media/'.$target->public_id.'/wall_1920/1')->assertStatus(404);
        self::assertNotContains($target->public_id, array_column($this->getJson('/api/public/wall/state')->assertOk()->json('items'), 'id'));
        self::assertNotContains($target->public_id, array_column($this->getJson('/api/public/gallery/media?limit=24')->assertOk()->json('items'), 'id'));

        // Rollback-safe tombstone guard: safety_status='rejected', show_now expired, outbox carries deleted=true
        $tomb = DB::table('media')->where('id', $target->id)->first();
        self::assertSame('rejected', $tomb->safety_status);
        self::assertSame('expired', DB::table('wall_commands')->where('command_id', 'cmd-v18-del-target')->value('status'));
        $delOutbox = DB::table('outbox')->where('kind', 'media.changed')->orderByDesc('id')->first();
        $outboxPayload = json_decode((string) $delOutbox->payload, true);
        self::assertTrue((bool) ($outboxPayload['deleted'] ?? false));

        // Clean 1-attempt terminal media is purged immediately via PurgeDeletedMediaJob (sync in PHPUnit)
        self::assertNotNull($tomb->purged_at);
        self::assertFileDoesNotExist($storage->absolutePath($target->storage_key));
        self::assertFileExists($storage->absolutePath($neighbor->storage_key));
        self::assertSame(0, DB::table('media_variants')->where('media_id', $target->id)->count());
        self::assertSame($before - (int) $target->bytes, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));

        // Repeated purge is idempotent and never double-releases quota
        $purge = app(\App\Modules\Media\Services\PermanentMediaPurge::class);
        self::assertSame(0, $purge->run());
        self::assertSame($before - (int) $target->bytes, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));

        // Audit logs capture both delete request and physical purge
        self::assertTrue(DB::table('system_audit_logs')->where('media_public_id', $target->public_id)->where('action', 'delete')->exists());
        self::assertTrue(DB::table('system_audit_logs')->where('media_public_id', $target->public_id)->where('action', 'purged')->exists());
    }

    public function testV18PurgeDefersRetriedRecentRunAndRetriesPartialStorageFailureSafely(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $b64 = base64_encode($this->createSyntheticJpegBytes(160, 120));
        foreach (['DEFER', 'PARTIAL'] as $tag) {
            $this->postJson('/api/webhooks/evolution-go', [
                'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
                'data' => [
                    'Info' => ['ID' => 'WAMID-V18-'.$tag, 'Chat' => '120363000000000001@g.us',
                        'Sender' => '5548999990002@s.whatsapp.net', 'IsGroup' => true, 'IsFromMe' => false],
                    'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg'], 'base64' => $b64],
                ],
            ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        }

        $rows = DB::table('media')->orderBy('id')->get();
        $deferred = $rows[0];
        $partial = $rows[1];
        $storage = app(StorageService::class);
        $purge = app(\App\Modules\Media\Services\PermanentMediaPurge::class);

        // 1. Retried recent run (attempts > 1 within 7 min): immediate revocation, but physical purge deferred
        DB::table('processing_runs')->where('media_id', $deferred->id)->update([
            'attempts' => 2,
            'started_at' => now(),
            'updated_at' => now(),
        ]);
        $usedBeforeDefer = (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes');
        $this->actingAs($this->admin)
            ->deleteJson('/api/admin/media/'.$deferred->public_id, ['confirm' => true, 'expected_revision' => 0])
            ->assertOk();

        self::assertNull(DB::table('media')->where('id', $deferred->id)->value('purged_at'));
        self::assertFileExists($storage->absolutePath($deferred->storage_key));
        self::assertSame($usedBeforeDefer, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));

        // Once grace period passes, reconciler purge completes cleanly and releases exact quota once
        DB::table('processing_runs')->where('media_id', $deferred->id)->update(['started_at' => now()->subMinutes(8)]);
        self::assertSame(1, $purge->run());
        self::assertNotNull(DB::table('media')->where('id', $deferred->id)->value('purged_at'));
        self::assertFileDoesNotExist($storage->absolutePath($deferred->storage_key));
        self::assertSame($usedBeforeDefer - (int) $deferred->bytes, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));

        // 2. Partial storage failure: replace original file with a directory so unlink cannot remove it
        $origPath = $storage->absolutePath($partial->storage_key);
        $origContents = file_get_contents($origPath);
        unlink($origPath);
        mkdir($origPath, 0770, true);
        file_put_contents($origPath.DIRECTORY_SEPARATOR.'lock.tmp', 'busy');

        $usedBeforePartial = (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes');
        $this->actingAs($this->admin)
            ->deleteJson('/api/admin/media/'.$partial->public_id, ['confirm' => true, 'expected_revision' => 0])
            ->assertOk();

        // Revoked immediately (404), but NOT marked purged and quota NOT released until disk cleanup succeeds
        $this->get('/media/'.$partial->public_id.'/wall_1920/1')->assertStatus(404);
        self::assertNull(DB::table('media')->where('id', $partial->id)->value('purged_at'));
        self::assertSame($usedBeforePartial, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));
        self::assertTrue(DB::table('system_audit_logs')->where('media_public_id', $partial->public_id)->where('action', 'purge_retry')->exists());

        // Restore normal file so next reconciler run succeeds cleanly
        unlink($origPath.DIRECTORY_SEPARATOR.'lock.tmp');
        rmdir($origPath);
        file_put_contents($origPath, $origContents);

        self::assertSame(1, $purge->run());
        self::assertNotNull(DB::table('media')->where('id', $partial->id)->value('purged_at'));
        self::assertFileDoesNotExist($origPath);
        self::assertSame($usedBeforePartial - (int) $partial->bytes, (int) DB::table('events')->where('id', $this->event->id)->value('used_bytes'));
    }

    public function testV18DirectToWallManualUploadPublishesWallOnlyWithoutGalleryExposure(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $jpegBytes = $this->createSyntheticJpegBytes(320, 240);
        $uploadService = app(\App\Modules\Upload\Services\UploadService::class);

        // 1. Pre-publication invariant: even with manual_review + manual_auto_publish=false, wall_only is stamped in media_editorial BEFORE publish
        $this->event->update(['manual_auto_publish' => false]);
        $batchPre = $this->actingAs($this->admin)->postJson('/api/admin/uploads/batches', [
            'operation_id' => 'v18-wall-pre-1',
            'policy' => 'manual_review',
            'wall_only' => true,
        ])->assertStatus(201)->json('batch');
        self::assertTrue((bool) ($batchPre['wall_only'] ?? false));

        $regPre = $this->actingAs($this->admin)->postJson('/api/admin/uploads/batches/'.$batchPre['id'].'/files', [
            'files' => [['client_file_id' => 'c-wall-pre', 'name' => 'exclusiva-pre.jpg', 'kind' => 'image', 'mime' => 'image/jpeg', 'bytes' => strlen($jpegBytes)]],
        ])->assertStatus(201)->json('accepted.0');
        self::assertTrue((bool) ($regPre['wall_only'] ?? false));

        // Idempotent resume re-registration preserves wall_only=true
        $regPreDup = $this->actingAs($this->admin)->postJson('/api/admin/uploads/batches/'.$batchPre['id'].'/files', [
            'files' => [['client_file_id' => 'c-wall-pre', 'name' => 'exclusiva-pre.jpg', 'kind' => 'image', 'mime' => 'image/jpeg', 'bytes' => strlen($jpegBytes)]],
        ])->assertStatus(201)->json('accepted.0');
        self::assertSame($regPre['id'], $regPreDup['id']);
        self::assertTrue((bool) ($regPreDup['wall_only'] ?? false));

        $spoolPre = $this->storageRoot.'/spool/tus/'.$regPre['id'];
        @mkdir(dirname($spoolPre), 0770, true);
        file_put_contents($spoolPre, $jpegBytes);
        $finPre = $uploadService->finalizeUploadedFile($regPre['id'], $spoolPre, $regPre['id']);
        self::assertNotEmpty($finPre['media_id']);
        $preMediaRow = DB::table('media')->where('public_id', $finPre['media_id'])->first();
        $preEditorial = DB::table('media_editorial')->where('media_id', $preMediaRow->id)->first();
        self::assertNull($preMediaRow->first_published_at);
        self::assertNull($preMediaRow->published_sequence);
        self::assertTrue((bool) $preEditorial->featured, 'media_editorial.featured must be set BEFORE publication');
        self::assertGreaterThan(0, (int) $preEditorial->feature_sequence);

        // 2. Full auto-publish flow: directly enters wall_state (wallOnly=true), NEVER enters public gallery or gallery changes!
        $this->event->update(['manual_auto_publish' => true]);
        $batch = $this->actingAs($this->admin)->postJson('/api/admin/uploads/batches', [
            'operation_id' => 'v18-wall-live-1',
            'policy' => 'auto_publish',
            'wall_only' => true,
        ])->assertStatus(201)->json('batch');

        $reg = $this->actingAs($this->admin)->postJson('/api/admin/uploads/batches/'.$batch['id'].'/files', [
            'files' => [['client_file_id' => 'c-wall-live', 'name' => 'exclusiva-telao.jpg', 'kind' => 'image', 'mime' => 'image/jpeg', 'bytes' => strlen($jpegBytes)]],
        ])->assertStatus(201)->json('accepted.0');

        $spool = $this->storageRoot.'/spool/tus/'.$reg['id'];
        file_put_contents($spool, $jpegBytes);
        $fin = $uploadService->finalizeUploadedFile($reg['id'], $spool, $reg['id']);
        $pubId = (string) $fin['media_id'];

        $gal = $this->getJson('/api/public/gallery/media?limit=24')->assertOk()->json();
        self::assertSame(0, (int) $gal['total']);
        self::assertSame(0, (int) $gal['counts']['all']);
        self::assertSame([], $this->getJson('/api/public/gallery/featured')->assertOk()->json('items'));

        $galChanges = $this->getJson('/api/public/changes?after=0&limit=50')->assertOk()->json('changes');
        foreach ($galChanges as $chg) {
            if ($chg['public_id'] === $pubId) {
                self::assertSame('remove', $chg['operation'], 'Direct-to-wall upload must NEVER emit gallery upsert');
            }
        }

        $wall = $this->getJson('/api/public/wall/state')->assertOk()->json('items');
        $wallItem = collect($wall)->firstWhere('id', $pubId);
        self::assertNotNull($wallItem);
        self::assertTrue((bool) ($wallItem['wallOnly'] ?? false));

        $wallChanges = $this->getJson('/api/public/changes?audience=wall&after=0&limit=50')->assertOk()->json('changes');
        self::assertContains($pubId, array_column(array_filter($wallChanges, fn ($c) => $c['operation'] === 'upsert'), 'public_id'));

        $adminFeat = $this->actingAs($this->admin)->getJson('/api/admin/media?tab=featured')->assertOk()->json('items');
        self::assertContains($pubId, array_column($adminFeat, 'id'));

        // 3. Delete the uploaded media permanently -> upload batch reflects state='deleted' and media_id=null
        $this->actingAs($this->admin)
            ->deleteJson('/api/admin/media/'.$pubId, ['confirm' => true, 'expected_revision' => 0])
            ->assertOk();
        $batchAfter = $this->actingAs($this->admin)
            ->getJson('/api/admin/uploads/batches/'.$batch['id'])
            ->assertOk()
            ->json('files.0');
        self::assertSame('deleted', $batchAfter['state']);
        self::assertNull($batchAfter['media_id']);
        self::assertNull($batchAfter['thumb_url']);
    }

    public function testWallShowNowDeliversOutboxImmediatelyExposesWallFallbackAndClearsOnHideOrDelete(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        $b64 = base64_encode($this->createSyntheticJpegBytes(180, 120));

        foreach (['SN1', 'SN2', 'SN3'] as $tag) {
            $this->postJson('/api/webhooks/evolution-go', [
                'event' => 'Message',
                'instanceId' => 'inst-e2e',
                'instanceToken' => 'tok-e2e',
                'data' => [
                    'Info' => [
                        'ID' => 'WAMID-SHOWNOW-'.$tag,
                        'Chat' => '120363000000000001@g.us',
                        'Sender' => '5548999990011@s.whatsapp.net',
                        'IsGroup' => true,
                        'IsFromMe' => false,
                    ],
                    'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg'], 'base64' => $b64],
                ],
            ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        }

        $rows = DB::table('media')->orderBy('id')->get();
        self::assertCount(3, $rows);
        [$m1, $m2, $m3] = [$rows[0], $rows[1], $rows[2]];

        // 1. Immediate outbox delivery: even with `realtime` queue dispatch blocked, sendCommand delivers synchronously!
        config(['aniver.failpoints.dispatch_queue' => 'realtime']);
        try {
            $cmd1 = $this->actingAs($this->admin)->postJson('/api/admin/wall/commands', [
                'player_id' => 'tv-main',
                'action' => 'show_now',
                'payload' => ['media_id' => $m1->public_id],
            ])->assertStatus(202)->json('command');
        } finally {
            config(['aniver.failpoints.dispatch_queue' => '']);
        }

        $outbox1 = DB::table('outbox')
            ->where('kind', 'wall.command')
            ->where('dedupe_key', 'wall.command:'.$cmd1['command_id'])
            ->first();
        self::assertNotNull($outbox1);
        self::assertSame('sent', $outbox1->state);
        self::assertNotNull($outbox1->sent_at);

        // 2. Wall-only HTTP fallback exposes active_command + distinct ETag/304, NEVER leaking to guest gallery changes
        $wallResp = $this->getJson('/api/public/changes?audience=wall&after=999')->assertOk();
        self::assertSame($cmd1['command_id'], $wallResp->json('active_command.command_id'));
        self::assertSame('show_now', $wallResp->json('active_command.action'));
        self::assertSame($m1->public_id, $wallResp->json('active_command.payload.media_id'));
        $wallEtag = (string) $wallResp->headers->get('ETag');
        self::assertNotSame('', $wallEtag);
        $this->get('/api/public/changes?audience=wall&after=999', ['If-None-Match' => $wallEtag])->assertStatus(304);

        $guestResp = $this->getJson('/api/public/changes?after=999')->assertOk();
        self::assertArrayNotHasKey('active_command', $guestResp->json());

        // 3. Hiding target media expires pending show_now command AND clears active_command fallback
        $this->actingAs($this->admin)->postJson('/api/admin/media/'.$m1->public_id.'/hide', [
            'expected_revision' => 0,
        ])->assertOk();
        self::assertSame('expired', DB::table('wall_commands')->where('command_id', $cmd1['command_id'])->value('status'));
        $wallAfterHide = $this->getJson('/api/public/changes?audience=wall&after=999')->assertOk();
        self::assertNull($wallAfterHide->json('active_command'));
        self::assertNotSame($wallEtag, (string) $wallAfterHide->headers->get('ETag'));

        // 4. Permanently deleting target media ALSO expires show_now AND clears active_command fallback
        $cmd2 = $this->actingAs($this->admin)->postJson('/api/admin/wall/commands', [
            'player_id' => 'tv-main',
            'action' => 'show_now',
            'payload' => ['media_id' => $m2->public_id],
        ])->assertStatus(202)->json('command');
        self::assertSame($m2->public_id, $this->getJson('/api/public/changes?audience=wall&after=999')->assertOk()->json('active_command.payload.media_id'));

        $this->actingAs($this->admin)->deleteJson('/api/admin/media/'.$m2->public_id, [
            'confirm' => true,
            'expected_revision' => 0,
        ])->assertOk();
        self::assertSame('expired', DB::table('wall_commands')->where('command_id', $cmd2['command_id'])->value('status'));
        self::assertNull($this->getJson('/api/public/changes?audience=wall&after=999')->assertOk()->json('active_command'));

        // 5. Fail-safe decoupling: unreachable Reverb NEVER breaks HTTP 202 and preserves pending outbox row for retry
        $origDefault = config('broadcasting.default');
        $origReverb = config('broadcasting.connections.reverb');
        try {
            config([
                'broadcasting.default' => 'reverb',
                'broadcasting.connections.reverb.options.host' => '127.0.0.1',
                'broadcasting.connections.reverb.options.port' => 19999,
                'broadcasting.connections.reverb.options.scheme' => 'http',
                'broadcasting.connections.reverb.options.useTLS' => false,
                'broadcasting.connections.reverb.client_options.connect_timeout' => 0.25,
                'broadcasting.connections.reverb.client_options.timeout' => 0.25,
            ]);
            app(\Illuminate\Broadcasting\BroadcastManager::class)->forgetDrivers();

            $cmd3 = $this->actingAs($this->admin)->postJson('/api/admin/wall/commands', [
                'player_id' => 'tv-main',
                'action' => 'show_now',
                'payload' => ['media_id' => $m3->public_id],
            ])->assertStatus(202)->json('command');

            $outbox3 = DB::table('outbox')
                ->where('kind', 'wall.command')
                ->where('dedupe_key', 'wall.command:'.$cmd3['command_id'])
                ->first();
            self::assertNotNull($outbox3);
            self::assertSame('pending', $outbox3->state);
            self::assertGreaterThanOrEqual(1, (int) $outbox3->attempts);
            self::assertNotEmpty($outbox3->last_error);
            // Active wall command HTTP fallback is still populated so /tela receives it even if Reverb is down!
            self::assertSame($m3->public_id, $this->getJson('/api/public/changes?audience=wall&after=999')->assertOk()->json('active_command.payload.media_id'));
        } finally {
            config([
                'broadcasting.default' => $origDefault,
                'broadcasting.connections.reverb' => $origReverb,
            ]);
            app(\Illuminate\Broadcasting\BroadcastManager::class)->forgetDrivers();
        }
    }

    public function testV19WhatsAppPresentationsSecurityPnLidOutboundAntiRaceAndDedupe(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        config([
            'aniver.evogo.base_url' => 'https://evogo.test',
            'aniver.evogo.instance_token' => 'tok-e2e',
            'aniver.evogo.allow_from_me' => true,
        ]);

        // 1. Feature flag OFF by default: authorized own text MUST remain blocked by own_text!
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message',
            'instanceId' => 'inst-e2e',
            'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => [
                    'ID' => 'WAMID-V19-OFF-1',
                    'Chat' => '120363000000000001@g.us',
                    'Sender' => '5548999990042@s.whatsapp.net',
                    'IsGroup' => true,
                    'IsFromMe' => true,
                ],
                'Message' => ['conversation' => '10-Flag desligada'],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk()->assertJsonPath('decision', 'ignored');
        self::assertSame(0, DB::table('wall_presentations')->count());

        // 2. RBAC on presentation WhatsApp settings: operator gets 403, admin gets 200 (masked phone)
        $this->actingAs($this->operator)
            ->patchJson('/api/admin/wall/presentations/settings', ['whatsapp_enabled' => true])
            ->assertStatus(403);

        $settingsRes = $this->actingAs($this->admin)
            ->patchJson('/api/admin/wall/presentations/settings', [
                'whatsapp_enabled' => true,
                'authorized_phone' => '(48) 99999-0042',
            ])
            ->assertOk()
            ->json('settings');
        self::assertTrue($settingsRes['whatsapp_enabled']);
        self::assertTrue($settingsRes['authorized_phone_configured']);
        self::assertSame('••••0042', $settingsRes['authorized_phone_masked']);
        self::assertStringNotContainsString('5548999990042', json_encode($settingsRes));

        // 3. Admin read-only identity sync maps authorized phone -> verified @lid via POST /group/info
        Http::fake([
            'https://evogo.test/group/info' => Http::response([
                'data' => [
                    'Participants' => [
                        ['JID' => '777888999001@lid', 'PhoneNumber' => '554899990042@s.whatsapp.net', 'LID' => '777888999001@lid'],
                        ['JID' => '111222333444@lid', 'PhoneNumber' => '5548988887777@s.whatsapp.net', 'LID' => '111222333444@lid'],
                    ],
                ],
            ], 200),
        ]);
        $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations/sync-whatsapp-identity')->assertStatus(403);
        $syncRes = $this->actingAs($this->admin)->postJson('/api/admin/wall/presentations/sync-whatsapp-identity')->assertOk()->json();
        self::assertSame(1, $syncRes['resolved_count']);
        self::assertSame(1, $syncRes['settings']['authorized_lids_count']);

        // 4. Unauthorized own account (different LID) & SendMessage event & Guest text NEVER create presentations
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => ['ID' => 'WAMID-V19-WRONG-OWN', 'Chat' => '120363000000000001@g.us', 'Sender' => '111222333444@lid', 'IsGroup' => true, 'IsFromMe' => true],
                'Message' => ['conversation' => '10-Outro celular'],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk()->assertJsonPath('decision', 'ignored');

        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'SendMessage', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => ['ID' => 'WAMID-V19-SENDMSG', 'Chat' => '120363000000000001@g.us', 'Sender' => '777888999001@lid', 'IsGroup' => true, 'IsFromMe' => true],
                'Message' => ['conversation' => '10-Evento SendMessage'],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk()->assertJsonPath('decision', 'ignored');

        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => ['ID' => 'WAMID-V19-GUEST-TXT', 'Chat' => '120363000000000001@g.us', 'Sender' => '111222333444@lid', 'IsGroup' => true, 'IsFromMe' => false],
                'Message' => ['conversation' => '10-Texto de convidado fica privado'],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        self::assertSame(0, DB::table('wall_presentations')->count());

        // 5. Outbound pre-reserved ID anti-race: reply intent reserves provider_message_id BEFORE HTTP call -> echo rejected!
        $guestInboxId = (int) DB::table('inbox_messages')->where('message_id', 'WAMID-V19-GUEST-TXT')->value('id');
        $this->actingAs($this->operator)->postJson('/api/admin/whatsapp/reply', [
            'inbox_id' => $guestInboxId,
            'text' => 'Obrigado pelo carinho!',
        ])->assertOk();
        $reservedOutboundId = (string) DB::table('reaction_intents')->where('inbox_id', $guestInboxId)->value('provider_message_id');
        self::assertStringStartsWith('ANV', $reservedOutboundId);

        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => ['ID' => $reservedOutboundId, 'Chat' => '120363000000000001@g.us', 'Sender' => '777888999001@lid', 'IsGroup' => true, 'IsFromMe' => true],
                'Message' => ['conversation' => 'Obrigado pelo carinho!'],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk()->assertJsonPath('decision', 'ignored');
        self::assertSame(0, DB::table('wall_presentations')->count());

        // 6. Authorized own @lid (with empty SenderAlt, matching real production!) + 10 duplicate deliveries -> strictly 1 presentation
        for ($d = 0; $d < 10; $d++) {
            $this->postJson('/api/webhooks/evolution-go', [
                'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
                'data' => [
                    'Info' => ['ID' => 'WAMID-V19-DEDUPE-1', 'Chat' => '120363000000000001@g.us', 'Sender' => '777888999001@lid', 'IsGroup' => true, 'IsFromMe' => true],
                    'Message' => ['conversation' => "10-Parabéns à família! 🎉\nLinha 2"],
                ],
            ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        }
        self::assertSame(1, DB::table('wall_presentations')->count());
        $p1 = DB::table('wall_presentations')->first();
        self::assertSame('text_notice', $p1->kind);
        self::assertSame(10, (int) $p1->duration_seconds);
        self::assertSame("Parabéns à família! 🎉\nLinha 2", $p1->normalized_text);
        self::assertSame(0, DB::table('media')->count(), 'text_notice MUST NEVER create rows in media table');

        // Outbox signal on shared channel carries ONLY revision metadata (ZERO presentation text!)
        $presOutbox = DB::table('outbox')->where('kind', 'wall.presentations')->orderByDesc('id')->first();
        self::assertNotNull($presOutbox);
        self::assertStringNotContainsString('Parabéns', (string) $presOutbox->payload);

        // 7. 9 more distinct messages => 10 consecutive queued presentations in FIFO order
        for ($i = 2; $i <= 10; $i++) {
            $this->postJson('/api/webhooks/evolution-go', [
                'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
                'data' => [
                    'Info' => ['ID' => 'WAMID-V19-SEQ-'.$i, 'Chat' => '120363000000000001@g.us', 'Sender' => '777888999001@lid', 'IsGroup' => true, 'IsFromMe' => true],
                    'Message' => ['conversation' => ($i * 5).'-Aviso sequencial #'.$i],
                ],
            ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        }
        $pubQueue = $this->getJson('/api/public/wall/presentations', $this->pairOfficialWall())->assertOk()->json('items');
        self::assertCount(10, $pubQueue);
        self::assertSame(10, $pubQueue[0]['durationSeconds']);
        self::assertSame('Aviso sequencial #10', $pubQueue[9]['text']);
        self::assertSame(50, $pubQueue[9]['durationSeconds']);
    }

    public function testV19ImageCaptionLifecycleApprovalHideDeleteAndOver500Media(): void
    {
        $this->event->update(['access_mode' => 'public_link', 'whatsapp_auto_publish' => false]);
        config(['aniver.evogo.allow_from_me' => true]);
        $this->actingAs($this->admin)->patchJson('/api/admin/wall/presentations/settings', [
            'whatsapp_enabled' => true,
            'authorized_phone' => '5548999990042',
            'authorized_lids' => ['777888999001@lid'],
        ])->assertOk();

        $b64 = base64_encode($this->createSyntheticJpegBytes(240, 180));

        // 1. Authorized own photo WITH caption while whatsapp_auto_publish=false -> waiting_media (NOT public yet!)
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => ['ID' => 'WAMID-V19-CAP-WAIT', 'Chat' => '120363000000000001@g.us', 'Sender' => '777888999001@lid', 'IsGroup' => true, 'IsFromMe' => true],
                'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg', 'caption' => '8-Foto aguardando aprovação 🎉'], 'base64' => $b64],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        $media1 = DB::table('media')->orderBy('id')->first();
        $pres1 = DB::table('wall_presentations')->where('media_id', $media1->id)->first();
        self::assertNotNull($pres1);
        self::assertSame('waiting_media', $pres1->state);
        self::assertSame(8, (int) $pres1->duration_seconds);
        $wallHeaders = $this->pairOfficialWall();
        self::assertSame([], $this->getJson('/api/public/wall/presentations', $wallHeaders)->assertOk()->json('items'));

        // Manual approve via EditorialService promotes waiting_media -> queued!
        $this->actingAs($this->admin)->postJson('/api/admin/media/'.$media1->public_id.'/approve', ['expected_revision' => 0])->assertOk();
        self::assertSame('queued', DB::table('wall_presentations')->where('id', $pres1->id)->value('state'));

        $queueAfterApprove = $this->getJson('/api/public/wall/presentations', $wallHeaders)->assertOk()->json('items');
        self::assertCount(1, $queueAfterApprove);
        self::assertSame('image_caption', $queueAfterApprove[0]['kind']);
        self::assertSame($media1->public_id, $queueAfterApprove[0]['media']['id']);
        self::assertSame('Foto aguardando aprovação 🎉', $queueAfterApprove[0]['text']);

        // Public gallery feed NEVER exposes caption or presentation text!
        $galBody = (string) $this->getJson('/api/public/gallery/media?limit=24')->assertOk()->getContent();
        self::assertStringNotContainsString('Foto aguardando aprovação', $galBody);
        $galChg = $this->getJson('/api/public/changes?after=0&limit=50')->assertOk();
        self::assertArrayNotHasKey('presentation_rev', $galChg->json());
        self::assertStringNotContainsString('Foto aguardando aprovação', (string) $galChg->getContent());

        // 2. Auto-publish path via PublisherService + guest photo caption stays strictly private
        $this->event->update(['whatsapp_auto_publish' => true]);
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => ['ID' => 'WAMID-V19-CAP-AUTO', 'Chat' => '120363000000000001@g.us', 'Sender' => '777888999001@lid', 'IsGroup' => true, 'IsFromMe' => true],
                'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg', 'caption' => 'Legenda automática 30s'], 'base64' => $b64],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();
        $this->postJson('/api/webhooks/evolution-go', [
            'event' => 'Message', 'instanceId' => 'inst-e2e', 'instanceToken' => 'tok-e2e',
            'data' => [
                'Info' => ['ID' => 'WAMID-V19-GUEST-CAP', 'Chat' => '120363000000000001@g.us', 'Sender' => '111222333444@lid', 'IsGroup' => true, 'IsFromMe' => false],
                'Message' => ['imageMessage' => ['mimetype' => 'image/jpeg', 'caption' => 'Legenda privada de convidado'], 'base64' => $b64],
            ],
        ], ['X-Webhook-Secret' => 'wh-secret-e2e'])->assertOk();

        $mediaRows = DB::table('media')->orderBy('id')->get();
        $media2 = $mediaRows[1];
        $pres2 = DB::table('wall_presentations')->where('media_id', $media2->id)->first();
        self::assertSame('queued', $pres2->state);
        self::assertSame(30, (int) $pres2->duration_seconds);
        self::assertSame(0, DB::table('wall_presentations')->where('media_id', $mediaRows[2]->id)->count());

        // 3. Hide photo #1 and permanently delete photo #2 -> both active presentations cancelled immediately!
        $this->actingAs($this->admin)->postJson('/api/admin/media/'.$media1->public_id.'/hide', ['expected_revision' => 1])->assertOk();
        self::assertSame('cancelled', DB::table('wall_presentations')->where('id', $pres1->id)->value('state'));
        self::assertSame('media_hidden', DB::table('wall_presentations')->where('id', $pres1->id)->value('cancelled_reason'));

        $this->actingAs($this->admin)->deleteJson('/api/admin/media/'.$media2->public_id, ['confirm' => true, 'expected_revision' => 0])->assertOk();
        self::assertSame('cancelled', DB::table('wall_presentations')->where('id', $pres2->id)->value('state'));
        self::assertSame('media_deleted', DB::table('wall_presentations')->where('id', $pres2->id)->value('cancelled_reason'));
        self::assertSame([], $this->getJson('/api/public/wall/presentations', $wallHeaders)->assertOk()->json('items'));

        // 4. >500 media projection safety: photo #3 (seq=3) sits behind 505 newer photos (outside wall/state LIMIT 500)
        $mediaOld = $mediaRows[2];
        $baseSeq = 10;
        $now = now();
        DB::transaction(function () use ($baseSeq, $now): void {
            for ($i = 0; $i < 505; $i++) {
                $seq = $baseSeq + $i;
                $bulkInboxId = DB::table('inbox_messages')->insertGetId([
                    'event_id' => $this->event->id,
                    'provider' => 'evolution_go',
                    'instance_id' => 'inst-test',
                    'group_id' => '120363000000000001@g.us',
                    'message_id' => 'MSG_BULK_OVER500_'.$i,
                    'participant' => '5548999990001@s.whatsapp.net',
                    'kind' => 'image',
                    'status' => 'processed',
                    'received_at' => $now,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
                $bulkSrcId = DB::table('media_sources')->insertGetId([
                    'event_id' => $this->event->id,
                    'kind' => 'whatsapp',
                    'whatsapp_inbox_id' => $bulkInboxId,
                    'created_at' => $now,
                ]);
                $mid = DB::table('media')->insertGetId([
                    'public_id' => sprintf('01over500media%012d', $i),
                    'event_id' => $this->event->id,
                    'source_id' => $bulkSrcId,
                    'media_type' => 'image',
                    'mime' => 'image/jpeg',
                    'width' => 1600,
                    'height' => 1067,
                    'bytes' => 1024,
                    'storage_key' => 'originals/1/bulk_'.$i.'.jpg',
                    'processing_status' => 'ready',
                    'safety_status' => 'approved',
                    'active_generation' => 1,
                    'first_published_at' => $now,
                    'published_sequence' => $seq,
                    'public_version' => 1,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
                DB::table('media_editorial')->insert(['media_id' => $mid, 'hidden' => false, 'featured' => false, 'revision' => 0, 'updated_at' => $now]);
            }
            DB::table('event_counters')->where('event_id', $this->event->id)->increment('last_change_seq');
        });
        app(\App\Modules\Operations\Services\EventCacheService::class)->invalidate((int) $this->event->id, $this->event->slug);
        $wallItems = $this->getJson('/api/public/wall/state')->assertOk()->json('items');
        self::assertCount(500, $wallItems);
        self::assertNotContains($mediaOld->public_id, array_column($wallItems, 'id'));

        $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations', [
            'kind' => 'image_caption',
            'media_id' => $mediaOld->public_id,
            'text' => 'Foto antiga além das 500 mais recentes!',
            'duration_seconds' => 12,
            'visual_style' => 'navy_velvet',
            'display_mode' => 'show_now',
        ], ['Idempotency-Key' => 'v19-over-500-op'])->assertStatus(201);

        $over500Queue = $this->getJson('/api/public/wall/presentations', $wallHeaders)->assertOk()->json('items');
        self::assertCount(1, $over500Queue);
        self::assertSame($mediaOld->public_id, $over500Queue[0]['media']['id']);
        self::assertNotEmpty($over500Queue[0]['media']['wallSrc']);
        self::assertTrue($over500Queue[0]['media']['cacheAuthorized']);
    }

    public function testV19AdminDirectWithoutEvoGoPairedTvConfirmationsEtagAndXss(): void
    {
        $this->event->update(['access_mode' => 'public_link']);
        // Force Evolution Go completely disabled & unreachable -> admin panel presentations MUST still succeed 100%!
        config([
            'aniver.evogo.enabled' => false,
            'aniver.evogo.base_url' => 'http://127.0.0.1:19998',
        ]);

        $xssText = '<script>window.__xss=1</script><img src=x onerror=alert(1)> 🎉';
        $res1 = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations', [
            'kind' => 'text_notice',
            'text' => $xssText,
            'duration_seconds' => 15,
            'visual_style' => 'wine_gala',
            'display_mode' => 'next_transition',
        ], ['Idempotency-Key' => 'v19-admin-direct-1'])->assertStatus(201)->json('presentation');

        // Idempotent replay returns 200 with exact same ID
        $res1Dup = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations', [
            'kind' => 'text_notice',
            'text' => $xssText,
            'duration_seconds' => 15,
            'visual_style' => 'wine_gala',
            'display_mode' => 'next_transition',
        ], ['Idempotency-Key' => 'v19-admin-direct-1'])->assertOk()->json('presentation');
        self::assertSame($res1['id'], $res1Dup['id']);
        self::assertSame($xssText, $res1['text']);

        self::assertGreaterThan(0, (int) $this->getJson('/api/public/changes?audience=wall&after=999')->assertOk()->json('presentation_rev'));

        // Unpaired / anonymous browsers MUST get 401 on started/completed (cannot consume globally!)
        $this->postJson('/api/wall/presentations/'.$res1['id'].'/started', ['playback_id' => 'pb-anon-12345'])->assertStatus(401);
        $this->postJson('/api/wall/presentations/'.$res1['id'].'/completed', ['playback_id' => 'pb-anon-12345', 'visible_ms' => 15000])->assertStatus(401);
        self::assertSame('queued', DB::table('wall_presentations')->where('public_id', $res1['id'])->value('state'));

        // Pair official TV -> confirm started + idempotent replay + completed
        $authHdr = $this->pairOfficialWall();
        $pubResp = $this->getJson('/api/public/wall/presentations', $authHdr)->assertOk()->assertJsonPath('items.0.text', $xssText);
        $etag = (string) $pubResp->headers->get('ETag');
        self::assertNotSame('', $etag);
        $this->get('/api/public/wall/presentations', $authHdr + ['If-None-Match' => $etag])->assertStatus(304);
        $this->getJson('/api/public/wall/presentations', ['If-None-Match' => $etag])->assertOk()->assertJsonPath('items', []);
        $this->getJson('/api/public/wall/state', $authHdr)->assertOk()->assertJsonMissingPath('presentations');

        $this->postJson('/api/wall/presentations/'.$res1['id'].'/started', ['playback_id' => 'pb-tv-00001'], $authHdr)
            ->assertOk()->assertJsonPath('state', 'displaying')->assertJsonPath('replayed', false);
        $this->postJson('/api/wall/presentations/'.$res1['id'].'/started', ['playback_id' => 'pb-tv-00001'], $authHdr)
            ->assertOk()->assertJsonPath('replayed', true);
        $this->postJson('/api/wall/presentations/'.$res1['id'].'/completed', ['playback_id' => 'pb-tv-00001', 'visible_ms' => 14950], $authHdr)
            ->assertOk()->assertJsonPath('state', 'completed')->assertJsonPath('replayed', false);

        self::assertSame([], $this->getJson('/api/public/wall/presentations', $authHdr)->assertOk()->json('items'));
        self::assertSame(14950, (int) DB::table('wall_presentations')->where('public_id', $res1['id'])->value('actual_visible_ms'));

        // Requeue completed presentation -> TV starts displaying it -> operator holding initial revision=1 MUST still cancel without spurious 409!
        $requeued = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations/'.$res1['id'].'/requeue', [
            'display_mode' => 'show_now',
        ], ['Idempotency-Key' => 'v19-requeue-1'])->assertStatus(201)->json('presentation');
        self::assertNotSame($res1['id'], $requeued['id']);
        self::assertSame('show_now', $requeued['display_mode']);

        $this->postJson('/api/wall/presentations/'.$requeued['id'].'/started', ['playback_id' => 'pb-tv-requeued-01'], $authHdr)
            ->assertOk()->assertJsonPath('state', 'displaying');

        $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations/'.$requeued['id'].'/cancel', [
            'expected_revision' => 99,
        ])->assertStatus(409);
        $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations/'.$requeued['id'].'/cancel', [
            'expected_revision' => 1,
        ])->assertOk()->assertJsonPath('presentation.state', 'cancelled');
    }

    private function pairOfficialWall(): array
    {
        $pair = $this->actingAs($this->admin)->postJson('/api/wall/pair', [
            'wall_id' => 'main',
            'player_id' => 'tv-main',
        ])->assertStatus(201)->json();

        return ['Authorization' => 'Bearer '.$pair['session_token']];
    }

    public function testV192OneShotOwnershipInterruptedNeverRequeuesOutOfOrderAndAuditTelemetry(): void
    {
        $this->event->update(['access_mode' => 'public_link']);

        // Pair the official TV and a secondary media-only display.
        $pair1 = $this->actingAs($this->admin)->postJson('/api/wall/pair', [
            'wall_id' => 'main',
            'player_id' => 'tv-main',
        ])->assertStatus(201)->json();
        $pair2 = $this->actingAs($this->admin)->postJson('/api/wall/pair', [
            'wall_id' => 'backup',
            'player_id' => 'tv-backup',
        ])->assertStatus(201)->json();
        $hdr1 = ['Authorization' => 'Bearer '.$pair1['session_token']];
        $hdr2 = ['Authorization' => 'Bearer '.$pair2['session_token']];

        // Pairing alone does not prove that the official player has opened /tela.
        $adminList = $this->actingAs($this->admin)->getJson('/api/admin/wall/presentations')->assertOk()->json();
        self::assertSame($pair1['session_id'], $adminList['official_tv']['session_id']);
        self::assertFalse($adminList['official_tv']['online']);
        $this->postJson('/api/wall/heartbeat', ['heartbeat_seq' => 1], $hdr1)->assertOk();
        $this->actingAs($this->admin)->getJson('/api/admin/wall/presentations')->assertOk()->assertJsonPath('official_tv.online', true);
        self::assertFalse((bool) ($adminList['settings']['show_timer_on_wall'] ?? true));
        self::assertFalse((bool) ($adminList['settings']['show_progress_on_wall'] ?? true));

        // 1. Exclusive ownership & duplicate started/completed + 2nd TV / 2nd tab 409 rejections
        $secretNotice = 'Aviso secreto para auditar zero vazamento em logs';
        $p1 = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations', [
            'kind' => 'text_notice',
            'text' => $secretNotice,
            'duration_seconds' => 5,
            'display_mode' => 'show_now',
        ], ['Idempotency-Key' => 'v192-p1'])->assertStatus(201)->json('presentation');

        $this->getJson('/api/public/wall/presentations', $hdr2)->assertOk()->assertJsonPath('items', []);
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/started', ['playback_id' => 'pb-v192-tv2-b'], $hdr2)
            ->assertStatus(401);

        // TV-1 starts playback -> moves to displaying; public `items` no longer includes it (lives only in `displaying`)
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/started', [
            'playback_id' => 'pb-v192-tv1-a',
            'metrics' => ['arrival_to_visible_ms' => 42, 'cache_hit' => true],
        ], $hdr1)->assertOk()->assertJsonPath('state', 'displaying')->assertJsonPath('accepted', true);

        $pubWhileDisplaying = $this->getJson('/api/public/wall/presentations', $hdr1)->assertOk()->json();
        self::assertSame([], $pubWhileDisplaying['items'], 'Displaying presentation MUST NOT stay in queued items');
        self::assertCount(1, $pubWhileDisplaying['displaying']);
        self::assertSame($p1['id'], $pubWhileDisplaying['displaying'][0]['id']);
        self::assertSame('pb-v192-tv1-a', $pubWhileDisplaying['displaying'][0]['activePlaybackId']);

        // The secondary display cannot claim an active or queued notice.
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/started', ['playback_id' => 'pb-v192-tv2-b'], $hdr2)
            ->assertStatus(401);

        // 2nd tab on TV-1 (different playback_id) trying to start -> 409 already_displaying!
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/started', ['playback_id' => 'pb-v192-tv1-tab2'], $hdr1)
            ->assertStatus(409)->assertJsonPath('error', 'already_displaying');

        // Duplicate started from owning TV-1 + same playback_id -> idempotent 200 replayed=true
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/started', ['playback_id' => 'pb-v192-tv1-a'], $hdr1)
            ->assertOk()->assertJsonPath('replayed', true)->assertJsonPath('state', 'displaying');

        // The secondary TV and the wrong playback ID cannot complete a notice.
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/completed', ['playback_id' => 'pb-v192-tv2-b', 'visible_ms' => 5000], $hdr2)
            ->assertStatus(401);
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/completed', ['playback_id' => 'pb-v192-tv1-wrong', 'visible_ms' => 5000], $hdr1)
            ->assertStatus(409)->assertJsonPath('error', 'playback_ownership_mismatch');

        // Owning TV-1 completes with structured metrics
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/completed', [
            'playback_id' => 'pb-v192-tv1-a',
            'visible_ms' => 5040,
            'exit_reason' => 'completed',
            'metrics' => [
                'arrival_to_visible_ms' => 42,
                'overhold_ms' => 18,
                'transition_ms' => 18,
                'fallback_used' => false,
                'cache_hit' => true,
            ],
        ], $hdr1)->assertOk()->assertJsonPath('state', 'completed')->assertJsonPath('replayed', false);

        // Duplicate completed (same playback_id) -> idempotent 200 replayed=true
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/completed', [
            'playback_id' => 'pb-v192-tv1-a',
            'visible_ms' => 5040,
        ], $hdr1)->assertOk()->assertJsonPath('replayed', true)->assertJsonPath('state', 'completed');

        // Late/foreign event on already-terminal notice -> ignored safely without altering state or recording duplicate row
        $pbCountBefore = DB::table('wall_presentation_playbacks')->count();
        $this->postJson('/api/wall/presentations/'.$p1['id'].'/started', ['playback_id' => 'pb-v192-late-01'], $hdr1)
            ->assertOk()->assertJsonPath('accepted', false)->assertJsonPath('ignored', true)->assertJsonPath('reason', 'already_terminal');
        self::assertSame($pbCountBefore, DB::table('wall_presentation_playbacks')->count());

        // 2. An out-of-order completion cannot consume a notice without an admitted owner.
        $p2 = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations', [
            'kind' => 'text_notice',
            'text' => 'Teste fora de ordem',
            'duration_seconds' => 10,
        ], ['Idempotency-Key' => 'v192-p2'])->assertStatus(201)->json('presentation');

        $this->postJson('/api/wall/presentations/'.$p2['id'].'/completed', [
            'playback_id' => 'pb-v192-ooo-1',
            'visible_ms' => 9990,
            'exit_reason' => 'completed',
        ], $hdr1)->assertStatus(409)->assertJsonPath('error', 'playback_not_started');

        $this->postJson('/api/wall/presentations/'.$p2['id'].'/started', [
            'playback_id' => 'pb-v192-ooo-1',
        ], $hdr1)->assertOk()->assertJsonPath('accepted', true)->assertJsonPath('state', 'displaying');
        $this->postJson('/api/wall/presentations/'.$p2['id'].'/completed', [
            'playback_id' => 'pb-v192-ooo-1',
            'visible_ms' => 9990,
        ], $hdr1)->assertOk()->assertJsonPath('state', 'completed');

        // 3. Reconciler NEVER returns stuck displaying presentation back to queued -> terminal `interrupted`!
        $p3 = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations', [
            'kind' => 'text_notice',
            'text' => 'Aviso queda de energia',
            'duration_seconds' => 5,
        ], ['Idempotency-Key' => 'v192-p3'])->assertStatus(201)->json('presentation');

        $this->postJson('/api/wall/presentations/'.$p3['id'].'/started', ['playback_id' => 'pb-v192-stuck'], $hdr1)->assertOk();
        DB::table('wall_presentations')->where('public_id', $p3['id'])->update([
            'started_at' => now()->subSeconds(120),
        ]);
        $changed = app(\App\Modules\Presentations\Services\PresentationService::class)->expireStalePresentations();
        self::assertGreaterThanOrEqual(1, $changed);
        $p3Row = DB::table('wall_presentations')->where('public_id', $p3['id'])->first();
        self::assertSame('interrupted', $p3Row->state, 'Interrupted presentation MUST NEVER return to queued');
        self::assertSame('playback_interrupted_timeout', $p3Row->cancelled_reason);
        self::assertSame([], $this->getJson('/api/public/wall/presentations', $hdr1)->assertOk()->json('items'));

        // Explicit Reexibir creates brand-new ID with idempotency on double-click
        $re1 = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations/'.$p3['id'].'/requeue', [
            'display_mode' => 'next_transition',
        ], ['Idempotency-Key' => 'v192-requeue-dup'])->assertStatus(201)->json('presentation');
        $re2 = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations/'.$p3['id'].'/requeue', [
            'display_mode' => 'next_transition',
        ], ['Idempotency-Key' => 'v192-requeue-dup'])->assertOk()->json('presentation');
        self::assertNotSame($p3['id'], $re1['id']);
        self::assertSame($re1['id'], $re2['id']);

        // 4. Expired presentation cannot be started or displayed later
        $p4 = $this->actingAs($this->operator)->postJson('/api/admin/wall/presentations', [
            'kind' => 'text_notice',
            'text' => 'Aviso expirado',
            'duration_seconds' => 5,
        ], ['Idempotency-Key' => 'v192-p4'])->assertStatus(201)->json('presentation');
        DB::table('wall_presentations')->where('public_id', $p4['id'])->update([
            'expires_at' => now()->subMinutes(5),
        ]);
        app(\App\Modules\Operations\Services\EventCacheService::class)->invalidate((int) $this->event->id, $this->event->slug);
        self::assertNotContains($p4['id'], array_column($this->getJson('/api/public/wall/presentations', $hdr1)->assertOk()->json('items'), 'id'));
        $this->postJson('/api/wall/presentations/'.$p4['id'].'/started', ['playback_id' => 'pb-v192-exp'], $hdr1)
            ->assertOk()->assertJsonPath('accepted', false)->assertJsonPath('state', 'expired')->assertJsonPath('reason', 'expired');

        // 5. TV-reported interruption (reload/preempt) marks terminal `interrupted` with exact reason
        $this->postJson('/api/wall/presentations/'.$re1['id'].'/started', ['playback_id' => 'pb-v192-int'], $hdr1)->assertOk();
        $this->postJson('/api/wall/presentations/'.$re1['id'].'/completed', [
            'playback_id' => 'pb-v192-int',
            'visible_ms' => 1400,
            'exit_reason' => 'interrupted',
            'reason' => 'tv_reloaded_mid_playback',
        ], $hdr1)->assertOk()->assertJsonPath('state', 'interrupted')->assertJsonPath('reason', 'tv_reloaded_mid_playback');

        // 6. Audit logs capture correlated telemetry with ZERO private presentation text leaked!
        $auditRows = DB::table('system_audit_logs')->where('category', 'presentation')->get();
        self::assertGreaterThanOrEqual(4, $auditRows->count());
        $completedAudit = $auditRows->firstWhere('action', 'tv_completed');
        self::assertNotNull($completedAudit);
        $ctx = json_decode((string) $completedAudit->context_json, true);
        self::assertSame($p1['id'], $ctx['presentation_id']);
        self::assertSame('pb-v192-tv1-a', $ctx['playback_id']);
        self::assertSame(18, $ctx['overhold_ms']);
        self::assertSame(true, $ctx['cache_hit']);
        foreach ($auditRows as $ar) {
            self::assertStringNotContainsString($secretNotice, (string) $ar->context_json);
        }
    }

    private function createSyntheticJpegBytes(int $w, int $h): string
    {
        $im = imagecreatetruecolor($w, $h);
        $navy = imagecolorallocate($im, 17, 28, 50);
        imagefilledrectangle($im, 0, 0, $w, $h, $navy);
        ob_start();
        imagejpeg($im, null, 85);
        $bytes = (string) ob_get_clean();
        imagedestroy($im);

        return $bytes;
    }
}

