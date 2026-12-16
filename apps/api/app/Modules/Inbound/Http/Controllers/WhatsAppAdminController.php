<?php
declare(strict_types=1);

namespace App\Modules\Inbound\Http\Controllers;

use App\Modules\Operations\Models\Event;
use App\Modules\WhatsApp\EvolutionGo\Contract;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;

class WhatsAppAdminController
{
    public function messages(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $limit = max(1, min(100, (int) $request->query('limit', 30)));
        $rows = DB::table('inbox_messages')
            ->where('event_id', $event->id)
            ->where('kind', 'text')
            ->orderByDesc('received_at')
            ->limit($limit)
            ->get(['id', 'message_id', 'text_body', 'quoted_message_id', 'received_at', 'status']);

        return response()->json([
            'messages' => $rows,
            'evogo' => [
                'enabled' => (bool) config('aniver.evogo.enabled'),
                'dry_run' => (bool) config('aniver.evogo.dry_run'),
                'reaction_enabled' => (bool) config('aniver.evogo.reaction_enabled'),
            ],
        ]);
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
        $key = [
            'instanceId' => (string) $inbox->instance_id,
            'groupJid' => (string) $inbox->group_id,
            'messageId' => (string) $inbox->message_id,
            'participant' => (string) $inbox->participant,
            'senderAlt' => (string) ($inbox->sender_alt ?? ''),
            'fromMe' => false,
        ];

        try {
            $envelope = Contract::replyText($key, $instance, $group, $data['text']);
        } catch (InvalidArgumentException $e) {
            return response()->json(['error' => $e->getMessage()], 422);
        }

        $dryRun = !config('aniver.evogo.enabled') || (bool) config('aniver.evogo.dry_run', true);

        DB::table('reaction_intents')->upsert([
            'inbox_id' => (int) $inbox->id,
            'purpose' => 'manual_reply_text',
            'payload_json' => json_encode($envelope, JSON_UNESCAPED_UNICODE),
            'state' => $dryRun ? 'dry_run' : 'pending',
            'attempts' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ], ['inbox_id', 'purpose'], ['payload_json', 'state', 'updated_at']);

        return response()->json([
            'ok' => true,
            'dry_run' => $dryRun,
            'path' => $envelope['path'],
        ], $dryRun ? 200 : 202);
    }
}
