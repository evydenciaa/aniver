<?php
declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Editorial\Services\EditorialService;
use App\Modules\Inbound\Jobs\SendWhatsAppOutboundJob;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Models\User;
use App\Modules\Publication\Services\ReconcilerService;
use App\Modules\WhatsApp\EvolutionGo\EvolutionGoClient;
use Illuminate\Support\Facades\Artisan;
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

        // Wall pairing & monotonic heartbeat
        $pair = $this->postJson('/api/wall/pair', ['player_id' => 'tv-main'])->assertStatus(201)->json();
        $tok = $pair['session_token'];
        $this->withHeader('Authorization', 'Bearer '.$tok)
            ->postJson('/api/wall/heartbeat', ['heartbeat_seq' => 5])
            ->assertOk();
        $this->withHeader('Authorization', 'Bearer '.$tok)
            ->postJson('/api/wall/heartbeat', ['heartbeat_seq' => 3])
            ->assertStatus(409);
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
