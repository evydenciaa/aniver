<?php
declare(strict_types=1);

namespace App\Modules\Inbound\Http\Controllers;

use App\Modules\Inbound\Jobs\SendWhatsAppOutboundJob;
use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Operations\Support\TimestampFormatter;
use App\Modules\WhatsApp\EvolutionGo\Contract;
use App\Modules\WhatsApp\EvolutionGo\EvolutionGoClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use InvalidArgumentException;

/**
 * Private operator/admin WhatsApp inbox, emoji reactions, structured quoted replies,
 * and Evolution Go 0.7.3 runtime status. Never exposes tokens, JIDs, or raw provider payloads.
 */
class WhatsAppAdminController
{
    public function __construct(
        private readonly EvolutionGoClient $evogo,
        private readonly ProjectionBuilder $projections,
        private readonly SafeQueueDispatcher $dispatcher,
    ) {}

    public function messages(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $limit = max(1, min(100, (int) $request->query('limit', 40)));
        $kindFilter = (string) $request->query('kind', 'all');

        $query = DB::table('inbox_messages')
            ->leftJoin('media_sources', 'media_sources.whatsapp_inbox_id', '=', 'inbox_messages.id')
            ->leftJoin('media', 'media.source_id', '=', 'media_sources.id')
            ->leftJoin('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->where('inbox_messages.event_id', $event->id);

        if (in_array($kindFilter, ['text', 'image', 'video'], true)) {
            $query->where('inbox_messages.kind', $kindFilter);
        }

        $rows = $query
            ->orderByDesc('inbox_messages.received_at')
            ->limit($limit)
            ->select([
                'inbox_messages.id',
                'inbox_messages.kind',
                'inbox_messages.from_me',
                'inbox_messages.sender_name',
                'inbox_messages.participant',
                'inbox_messages.sender_alt',
                'inbox_messages.group_id',
                'inbox_messages.provider_sent_at',
                'inbox_messages.text_body',
                'inbox_messages.caption',
                'inbox_messages.quoted_message_id',
                'inbox_messages.received_at',
                'inbox_messages.status',
                'media.public_id as media_public_id',
                'media.processing_status',
                'media.active_generation',
                'media_editorial.hidden as media_hidden',
            ])
            ->get();

        $inboxIds = $rows->pluck('id')->map(static fn ($v) => (int) $v)->all();
        $latestIntents = [];
        if ($inboxIds !== []) {
            $intentRows = DB::table('reaction_intents')
                ->whereIn('inbox_id', $inboxIds)
                ->orderByDesc('id')
                ->get(['id', 'inbox_id', 'kind', 'purpose', 'emoji', 'preview_text', 'state', 'sent_at', 'created_at']);
            foreach ($intentRows as $ir) {
                $iid = (int) $ir->inbox_id;
                if (!isset($latestIntents[$iid])) {
                    $latestIntents[$iid] = $ir;
                }
            }
        }

        $items = $rows->map(function ($r) use ($latestIntents): array {
            $thumb = null;
            if ($r->media_public_id && $r->processing_status === 'ready') {
                $vk = $r->kind === 'video' ? 'poster_320' : 'thumb_320';
                $thumb = $this->projections->variantUrl((string) $r->media_public_id, $vk, (int) $r->active_generation);
            }
            $intent = $latestIntents[(int) $r->id] ?? null;

            $isFromMe = (bool) ($r->from_me ?? false);
            $senderTag = null;
            if (!$isFromMe) {
                $rawId = (is_string($r->sender_alt) && $r->sender_alt !== '')
                    ? $r->sender_alt
                    : (is_string($r->participant) ? $r->participant : '');
                $digits = preg_replace('/\D+/', '', explode('@', $rawId)[0] ?? '');
                if (is_string($digits) && strlen($digits) >= 4) {
                    $senderTag = '••'.substr($digits, -4);
                }
            }

            return [
                'id' => (int) $r->id,
                'kind' => (string) $r->kind,
                'from_me' => $isFromMe,
                'sender_role' => $isFromMe ? 'own_account' : 'participant',
                'sender_name' => $r->sender_name,
                'sender_tag' => $senderTag,
                'group_context' => !empty($r->group_id) ? 'Grupo autorizado' : null,
                'provider_sent_at' => TimestampFormatter::toIso8601($r->provider_sent_at),
                'text_body' => $r->text_body,
                'caption' => $r->caption,
                'quoted_message_id' => $r->quoted_message_id,
                'received_at' => TimestampFormatter::toIso8601($r->received_at),
                'status' => (string) $r->status,
                'media_id' => $r->media_public_id,
                'media_hidden' => (bool) ($r->media_hidden ?? false),
                'thumb_url' => $thumb,
                'last_intent' => $intent ? [
                    'id' => (int) $intent->id,
                    'kind' => (string) $intent->kind,
                    'purpose' => (string) $intent->purpose,
                    'emoji' => $intent->emoji,
                    'preview_text' => $intent->preview_text,
                    'state' => (string) $intent->state,
                    'sent_at' => TimestampFormatter::toIso8601($intent->sent_at),
                ] : null,
            ];
        })->values();

        return response()->json([
            'messages' => $items,
            'settings' => $event->whatsappSettings(),
            'evogo' => [
                'enabled' => (bool) config('aniver.evogo.enabled'),
                'dry_run' => (bool) config('aniver.evogo.dry_run'),
                'configured' => $this->evogo->isConfigured(),
                'live_outbound' => $this->evogo->isLiveOutboundAllowed(),
            ],
        ]);
    }

    public function intents(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $limit = max(1, min(100, (int) $request->query('limit', 50)));
        $rows = DB::table('reaction_intents')
            ->join('inbox_messages', 'inbox_messages.id', '=', 'reaction_intents.inbox_id')
            ->leftJoin('media_sources', 'media_sources.whatsapp_inbox_id', '=', 'inbox_messages.id')
            ->leftJoin('media', 'media.source_id', '=', 'media_sources.id')
            ->where('inbox_messages.event_id', $event->id)
            ->orderByDesc('reaction_intents.id')
            ->limit($limit)
            ->select([
                'reaction_intents.id',
                'reaction_intents.inbox_id',
                'reaction_intents.purpose',
                'reaction_intents.kind',
                'reaction_intents.emoji',
                'reaction_intents.preview_text',
                'reaction_intents.state',
                'reaction_intents.attempts',
                'reaction_intents.last_error',
                'reaction_intents.provider_message_id',
                'reaction_intents.sent_at',
                'reaction_intents.created_at',
                'inbox_messages.kind as inbox_kind',
                'media.public_id as media_id',
            ])
            ->get()
            ->map(static fn ($it) => [
                'id' => (int) $it->id,
                'inbox_id' => (int) $it->inbox_id,
                'purpose' => (string) $it->purpose,
                'kind' => (string) $it->kind,
                'emoji' => $it->emoji,
                'preview_text' => $it->preview_text,
                'state' => (string) $it->state,
                'attempts' => (int) $it->attempts,
                'last_error' => $it->last_error,
                'provider_message_id' => $it->provider_message_id,
                'sent_at' => TimestampFormatter::toIso8601($it->sent_at),
                'created_at' => TimestampFormatter::toIso8601($it->created_at),
                'inbox_kind' => $it->inbox_kind,
                'media_id' => $it->media_id,
            ])
            ->values();

        return response()->json([
            'intents' => $rows,
            'live_outbound' => $this->evogo->isLiveOutboundAllowed(),
        ]);
    }

    public function status(Request $request): JsonResponse
    {
        return response()->json($this->evogo->checkInstanceStatus($request->boolean('fresh')));
    }

    public function react(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'inbox_id' => ['required', 'integer'],
            'emoji' => ['required', 'string', 'in:📸,📷,🕒,⏳,❤️,👍,🎉,remove'],
            'operation_id' => ['nullable', 'string', 'max:120'],
        ]);

        $inbox = DB::table('inbox_messages')
            ->where('id', (int) $data['inbox_id'])
            ->where('event_id', $event->id)
            ->first();

        if ($inbox === null) {
            return response()->json(['error' => 'inbox_not_found'], 404);
        }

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

        try {
            $envelope = Contract::reaction($key, $instance, $group, $data['emoji'], $allowFromMe);
        } catch (InvalidArgumentException $e) {
            return response()->json(['error' => $e->getMessage()], 422);
        }

        $actorId = (int) $request->user()->id;
        $opId = (string) ($request->header('Idempotency-Key') ?: ($data['operation_id'] ?? Str::uuid()->toString()));
        $live = $this->evogo->isLiveOutboundAllowed();
        $state = $live ? 'pending' : 'dry_run';

        $intent = DB::transaction(function () use ($event, $inbox, $actorId, $opId, $data, $envelope, $state): object {
            $existing = DB::table('reaction_intents')
                ->where('actor_id', $actorId)
                ->where('operation_id', $opId)
                ->first();
            if ($existing !== null) {
                return $existing;
            }

            $id = DB::table('reaction_intents')->insertGetId([
                'event_id' => $event->id,
                'inbox_id' => (int) $inbox->id,
                'purpose' => 'manual_reaction',
                'kind' => 'reaction',
                'operation_id' => $opId,
                'actor_id' => $actorId,
                'emoji' => $data['emoji'],
                'preview_text' => $data['emoji'] === 'remove' ? 'Remover reação' : "Reação manual {$data['emoji']}",
                'payload_json' => json_encode($envelope, JSON_UNESCAPED_UNICODE),
                'state' => $state,
                'attempts' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return DB::table('reaction_intents')->where('id', $id)->first();
        });

        if ($live && $intent->state === 'pending') {
            $this->dispatcher->dispatch(
                new SendWhatsAppOutboundJob((int) $intent->id),
                'reaction',
                'whatsapp_outbound',
                $event->id,
                null,
                (int) $inbox->id,
            );
        }

        return response()->json([
            'ok' => true,
            'dry_run' => !$live,
            'intent' => [
                'id' => (int) $intent->id,
                'emoji' => $intent->emoji,
                'state' => $intent->state,
                'path' => $envelope['path'],
            ],
        ], $live ? 202 : 200);
    }

    public function reply(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'inbox_id' => ['required', 'integer'],
            'text' => ['required', 'string', 'min:1', 'max:2000'],
            'operation_id' => ['nullable', 'string', 'max:120'],
        ]);

        $inbox = DB::table('inbox_messages')
            ->where('id', (int) $data['inbox_id'])
            ->where('event_id', $event->id)
            ->first();

        if ($inbox === null) {
            return response()->json(['error' => 'inbox_not_found'], 404);
        }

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

        $reservedOutboundId = Contract::generateOutboundMessageId();
        try {
            $envelope = Contract::replyText($key, $instance, $group, $data['text'], $allowFromMe, $reservedOutboundId);
        } catch (InvalidArgumentException $e) {
            return response()->json(['error' => $e->getMessage()], 422);
        }

        $actorId = (int) $request->user()->id;
        $opId = (string) ($request->header('Idempotency-Key') ?: ($data['operation_id'] ?? Str::uuid()->toString()));
        $live = $this->evogo->isLiveOutboundAllowed();
        $state = $live ? 'pending' : 'dry_run';

        $intent = DB::transaction(function () use ($event, $inbox, $actorId, $opId, $data, $envelope, $state, $reservedOutboundId): object {
            $existing = DB::table('reaction_intents')
                ->where('actor_id', $actorId)
                ->where('operation_id', $opId)
                ->first();
            if ($existing !== null) {
                return $existing;
            }

            // Persist pre-reserved provider_message_id BEFORE any Evolution Go HTTP call to prevent webhook echo race
            $id = DB::table('reaction_intents')->insertGetId([
                'event_id' => $event->id,
                'inbox_id' => (int) $inbox->id,
                'purpose' => 'manual_reply_text',
                'kind' => 'reply_text',
                'operation_id' => $opId,
                'actor_id' => $actorId,
                'emoji' => null,
                'preview_text' => mb_substr(trim($data['text']), 0, 300),
                'payload_json' => json_encode($envelope, JSON_UNESCAPED_UNICODE),
                'provider_message_id' => $reservedOutboundId,
                'state' => $state,
                'attempts' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return DB::table('reaction_intents')->where('id', $id)->first();
        });

        if ($live && $intent->state === 'pending') {
            $this->dispatcher->dispatch(
                new SendWhatsAppOutboundJob((int) $intent->id),
                'reaction',
                'whatsapp_outbound',
                $event->id,
                null,
                (int) $inbox->id,
            );
        }

        return response()->json([
            'ok' => true,
            'dry_run' => !$live,
            'path' => $envelope['path'],
            'intent' => [
                'id' => (int) $intent->id,
                'state' => $intent->state,
                'preview_text' => $intent->preview_text,
            ],
        ], $live ? 202 : 200);
    }

    public function updateSettings(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'reaction_enabled' => ['nullable', 'boolean'],
            'reaction_emoji' => ['nullable', 'string', 'in:📸,📷,❤️,👍,🎉'],
            'processing_reaction_enabled' => ['nullable', 'boolean'],
            'processing_reaction_emoji' => ['nullable', 'string', 'in:🕒,⏳'],
            'auto_reply_text_enabled' => ['nullable', 'boolean'],
            'auto_reply_text_template' => ['nullable', 'string', 'min:1', 'max:320'],
            'quick_templates' => ['nullable', 'array', 'min:1', 'max:8'],
            'quick_templates.*' => ['string', 'min:1', 'max:280'],
        ]);

        $theme = is_array($event->theme_json) ? $event->theme_json : [];
        $current = $event->whatsappSettings();
        $merged = array_merge($current, array_filter($data, static fn ($v) => $v !== null));
        $theme['whatsapp'] = $merged;

        $event->theme_json = $theme;
        $event->save();

        return response()->json([
            'ok' => true,
            'settings' => $event->whatsappSettings(),
        ]);
    }
}
