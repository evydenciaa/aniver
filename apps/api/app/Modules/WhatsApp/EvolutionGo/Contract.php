<?php
declare(strict_types=1);

namespace App\Modules\WhatsApp\EvolutionGo;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

/**
 * Pure contract adapter. No HTTP, persistence, logging or real sending.
 * Caller authenticates transport before normalize; sensitive returned fields
 * belong exclusively to encrypted, bounded server-side storage.
 */
final class Contract
{
    private static function field(array $a, string $key): mixed
    {
        $lower = $key === 'ID' ? 'id' : lcfirst($key);
        if ($lower !== $key && array_key_exists($key, $a) && array_key_exists($lower, $a) && $a[$key] !== $a[$lower]) {
            throw new InvalidArgumentException('conflicting field');
        }
        return $a[$key] ?? $a[$lower] ?? null;
    }

    private static function jid(mixed $v): string
    {
        if (is_array($v)) {
            $user = self::field($v, 'User');
            $server = self::field($v, 'Server');
            if (!is_string($user) || !is_string($server)) return '';
            $v = $user . '@' . $server;
        }
        if (!is_string($v) || !preg_match('/^[0-9]+(?:-[0-9]+)?(?::[0-9]+)?@(g\.us|s\.whatsapp\.net|lid)$/D', $v)) return '';
        return $v;
    }

    public static function normalize(array $p, string $instance, string $group, bool $allowFromMe = false): array
    {
        $ignore = static fn(string $reason): array => ['decision'=>'ignore','reason'=>$reason];
        if ($instance === '' || self::jid($group) !== $group || !str_ends_with($group, '@g.us')) {
            throw new InvalidArgumentException('missing allowlist');
        }
        if (($p['instanceId'] ?? null) !== $instance) return $ignore('instance');
        if (!is_string($p['event'] ?? null) || strtolower($p['event']) !== 'message') return $ignore('event');
        $d = $p['data'] ?? null;
        if (!is_array($d)) return $ignore('shape');
        if (self::field($d, 'IsUnavailable') === true) return $ignore('unavailable_message');
        $i = self::field($d, 'Info');
        $m = self::field($d, 'Message');
        if (!is_array($i) || !is_array($m)) return $ignore('shape');
        $chat = self::jid(self::field($i, 'Chat'));
        if ($chat !== $group || self::field($i, 'IsGroup') !== true) return $ignore('group');
        $fromMe = self::field($i, 'IsFromMe');
        if (!is_bool($fromMe) || ($fromMe === true && !$allowFromMe)) return $ignore('own_or_unknown');
        $id = self::field($i, 'ID');
        $sender = self::jid(self::field($i, 'Sender'));
        if (!is_string($id) || $id === '' || strlen($id)>160 || $sender === '' || str_ends_with($sender,'@g.us')) return $ignore('key');
        foreach (['IsViewOnce','IsViewOnceV2','IsViewOnceV2Extension','IsEphemeral','IsEdit'] as $flag) {
            if (self::field($d,$flag) === true) return $ignore('restricted');
        }
        if (self::field($d,'SourceWebMsg') !== null) return $ignore('history_source');
        foreach (['viewOnceMessage','viewOnceMessageV2','viewOnceMessageV2Extension','ephemeralMessage','protocolMessage','reactionMessage','encReactionMessage','albumMessage'] as $key) {
            if (isset($m[$key])) return $ignore('restricted_or_control');
        }
        $img = $m['imageMessage'] ?? null;
        $vid = $m['videoMessage'] ?? null;
        if (is_array($img) && is_array($vid)) return $ignore('ambiguous_media');
        $kind = is_array($img) ? 'image' : (is_array($vid) ? 'video' : 'text');
        // Never ingest own text messages even when allowFromMe=true (strict anti-loop for outbound text replies)
        if ($fromMe === true && $kind === 'text') return $ignore('own_text');
        $media = $img ?? $vid;
        if (is_array($media) && (($media['viewOnce'] ?? false) === true || ($media['gifPlayback'] ?? false) === true)) return $ignore('restricted_or_gif');
        $text = $kind === 'text' ? ($m['conversation'] ?? $m['extendedTextMessage']['text'] ?? null) : ($media['caption'] ?? null);
        if ($kind === 'text' && !is_string($text)) return $ignore('unsupported');
        $text = is_string($text) ? substr($text,0,4096) : null;
        $senderName = self::extractSenderName($i, $d);
        $providerSentAt = self::extractTimestamp($i);
        $key = ['instanceId'=>$instance,'groupJid'=>$group,'messageId'=>$id,'participant'=>$sender,'senderAlt'=>self::jid(self::field($i,'SenderAlt')),'fromMe'=>$fromMe];
        if ($kind === 'text') return ['decision'=>'text','key'=>$key,'text'=>$text,'senderName'=>$senderName,'providerSentAt'=>$providerSentAt,'quotedId'=>is_string($d['quoted']['stanzaID'] ?? null)?$d['quoted']['stanzaID']:null];
        // Support provider storage URL or inline base64 across Evolution Go 0.7.3 nesting levels; NEVER use encrypted imageMessage.url directly
        $url = $m['mediaUrl'] ?? $d['mediaUrl'] ?? null;
        $inline = $m['base64'] ?? $d['base64'] ?? $p['base64'] ?? null;
        $ref = is_string($url)&&$url!=='' ? ['kind'=>'storage_url','value'=>$url] :
            (is_string($inline)&&$inline!=='' ? ['kind'=>'inline_base64','value'=>$inline] :
                ['kind'=>'provider_download','value'=>['message'=>[$kind.'Message'=>$media]]]);
        return ['decision'=>'media','key'=>$key,'type'=>$kind,'caption'=>$text,'senderName'=>$senderName,'providerSentAt'=>$providerSentAt,'mediaRef'=>$ref,
            'fallback'=>['message'=>[$kind.'Message'=>$media]]];
    }

    private static function extractSenderName(array $info, array $data = []): ?string
    {
        $candidates = [
            self::field($info, 'PushName'),
            self::field($data, 'PushName'),
            self::field($info, 'VerifiedName'),
        ];
        foreach ($candidates as $raw) {
            if (!is_string($raw)) {
                continue;
            }
            $clean = trim((string) preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $raw));
            if ($clean !== '') {
                return function_exists('mb_substr') ? mb_substr($clean, 0, 120) : substr($clean, 0, 120);
            }
        }

        return null;
    }

    private static function extractTimestamp(array $info): ?string
    {
        $raw = self::field($info, 'Timestamp');
        if (is_int($raw) || (is_string($raw) && ctype_digit($raw))) {
            $ts = (int) $raw;
            if ($ts > 1_000_000_000_000) {
                $ts = (int) floor($ts / 1000);
            }
            if ($ts >= 946_684_800 && $ts <= 4_102_444_800) {
                return (new DateTimeImmutable('@'.$ts))->setTimezone(new DateTimeZone('UTC'))->format(DATE_ATOM);
            }
            return null;
        }
        if (is_string($raw) && trim($raw) !== '') {
            try {
                $dt = new DateTimeImmutable(trim($raw));
                $year = (int) $dt->format('Y');
                if ($year >= 2000 && $year <= 2100) {
                    return $dt->setTimezone(new DateTimeZone('UTC'))->format(DATE_ATOM);
                }
            } catch (\Throwable) {
                return null;
            }
        }
        return null;
    }

    private static function target(array $k, string $instance, string $group, bool $allowFromMe = false): array
    {
        $fromMe = $k['fromMe'] ?? null;
        if ($instance==='' || ($k['instanceId']??null)!==$instance || ($k['groupJid']??null)!==$group ||
            self::jid($group)!==$group || !str_ends_with($group,'@g.us') || !is_bool($fromMe) ||
            ($fromMe === true && !$allowFromMe) ||
            !is_string($k['messageId']??null) || $k['messageId']==='' || self::jid($k['participant']??null)==='' ||
            str_ends_with($k['participant'],'@g.us')) throw new InvalidArgumentException('unauthorized target');
        return $k;
    }

    public static function reaction(array $key,string $instance,string $group,string $emoji='📸',bool $allowFromMe=false): array
    {
        $k=self::target($key,$instance,$group,$allowFromMe);
        if (!in_array($emoji,['📸','📷','🕒','⏳','❤️','👍','🎉','remove'],true)) throw new InvalidArgumentException('reaction not allowed');
        return ['path'=>'/message/react','body'=>['number'=>$group,'id'=>$k['messageId'],'reaction'=>$emoji,'fromMe'=>(bool)$k['fromMe'],'participant'=>$k['participant']]];
    }

    public static function replyText(array $key,string $instance,string $group,string $text,bool $allowFromMe=false): array
    {
        $k=self::target($key,$instance,$group,$allowFromMe);
        if (trim($text)==='' || strlen($text)>2000) throw new InvalidArgumentException('invalid text');
        return ['path'=>'/send/text','body'=>['number'=>$group,'formatJid'=>false,'text'=>$text,'quoted'=>['messageId'=>$k['messageId'],'participant'=>$k['participant']]]];
    }

    public static function replyMedia(array $key,string $instance,string $group,string $approvedAssetUrl,string $type,string $caption='',bool $allowFromMe=false): array
    {
        $k=self::target($key,$instance,$group,$allowFromMe);
        // Transport MUST resolve this from a trusted asset ID, not an operator URL.
        if (!str_starts_with($approvedAssetUrl,'https://') || !in_array($type,['image','video'],true) || strlen($caption)>2000) throw new InvalidArgumentException('invalid asset');
        return ['path'=>'/send/media','body'=>['number'=>$group,'formatJid'=>false,'type'=>$type,'url'=>$approvedAssetUrl,'caption'=>$caption,'quoted'=>['messageId'=>$k['messageId'],'participant'=>$k['participant']]]];
    }
}
