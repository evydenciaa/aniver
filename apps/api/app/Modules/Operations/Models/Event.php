<?php
declare(strict_types=1);

namespace App\Modules\Operations\Models;

use App\Modules\Operations\Services\EventCacheService;
use Illuminate\Database\Eloquent\Model;

class Event extends Model
{
    protected $table = 'events';

    protected $fillable = [
        'slug',
        'name',
        'state',
        'access_mode',
        'manual_auto_publish',
        'whatsapp_auto_publish',
        'branding_revision',
        'theme_json',
        'quota_bytes',
        'used_bytes',
    ];

    protected function casts(): array
    {
        return [
            'manual_auto_publish' => 'boolean',
            'whatsapp_auto_publish' => 'boolean',
            'branding_revision' => 'integer',
            'theme_json' => 'array',
            'quota_bytes' => 'integer',
            'used_bytes' => 'integer',
        ];
    }

    protected static function booted(): void
    {
        $flush = static function (self $event): void {
            app(EventCacheService::class)->invalidate((int) $event->id, (string) $event->slug);
        };
        static::saved($flush);
        static::deleted($flush);
    }

    public static function current(): ?self
    {
        return self::query()->where('slug', config('aniver.event_slug'))->first()
            ?? self::query()->orderBy('id')->first();
    }

    public function publicProjection(): array
    {
        $cfg = is_array($this->theme_json) ? $this->theme_json : [];
        $ev = is_array($cfg['event'] ?? null) ? $cfg['event'] : [];
        $honorees = [];
        foreach (array_slice(is_array($ev['honorees'] ?? null) ? $ev['honorees'] : [], 0, 2) as $h) {
            if (!is_array($h)) {
                continue;
            }
            $honorees[] = [
                'name' => mb_substr((string) ($h['name'] ?? ''), 0, 80),
                'age' => is_int($h['age'] ?? null) ? $h['age'] : null,
                'accent' => in_array($h['accent'] ?? '', ['navy', 'wine'], true) ? $h['accent'] : 'navy',
            ];
        }

        return [
            'title' => mb_substr((string) ($ev['title'] ?? $this->name), 0, 150),
            'honorees' => $honorees,
            'startsAt' => is_string($ev['startsAt'] ?? null) ? $ev['startsAt'] : null,
            'endsAt' => is_string($ev['endsAt'] ?? null) ? $ev['endsAt'] : null,
            'timezone' => is_string($ev['timezone'] ?? null) ? $ev['timezone'] : 'America/Sao_Paulo',
            'state' => $this->state,
        ];
    }

    public function whatsappSettings(): array
    {
        $cfg = is_array($this->theme_json) ? $this->theme_json : [];
        $wa = is_array($cfg['whatsapp'] ?? null) ? $cfg['whatsapp'] : [];
        $allowedEmojis = ['📸', '📷', '❤️', '👍', '🎉'];
        $emoji = (string) ($wa['reaction_emoji'] ?? config('aniver.evogo.reaction_emoji', '📸'));
        if (!in_array($emoji, $allowedEmojis, true)) {
            $emoji = '📸';
        }
        $allowedProcEmojis = ['🕒', '⏳'];
        $procEmoji = (string) ($wa['processing_reaction_emoji'] ?? config('aniver.evogo.processing_reaction_emoji', '🕒'));
        if (!in_array($procEmoji, $allowedProcEmojis, true)) {
            $procEmoji = '🕒';
        }

        $templates = $wa['quick_templates'] ?? config('aniver.evogo.quick_templates', []);
        if (!is_array($templates) || $templates === []) {
            $templates = (array) config('aniver.evogo.quick_templates', []);
        }
        $cleanTemplates = [];
        foreach (array_slice($templates, 0, 8) as $tpl) {
            if (is_string($tpl) && trim($tpl) !== '') {
                $cleanTemplates[] = mb_substr(trim($tpl), 0, 280);
            }
        }

        return [
            'reaction_enabled' => array_key_exists('reaction_enabled', $wa)
                ? (bool) $wa['reaction_enabled']
                : (bool) config('aniver.evogo.reaction_enabled', true),
            'reaction_emoji' => $emoji,
            'processing_reaction_enabled' => array_key_exists('processing_reaction_enabled', $wa)
                ? (bool) $wa['processing_reaction_enabled']
                : (bool) config('aniver.evogo.processing_reaction_enabled', true),
            'processing_reaction_emoji' => $procEmoji,
            'auto_reply_text_enabled' => array_key_exists('auto_reply_text_enabled', $wa)
                ? (bool) $wa['auto_reply_text_enabled']
                : (bool) config('aniver.evogo.auto_reply_text_enabled', false),
            'auto_reply_text_template' => mb_substr(
                (string) ($wa['auto_reply_text_template'] ?? config('aniver.evogo.auto_reply_text_template', '📸 Publicado ao vivo na galeria e no telão! ✨🎉')),
                0,
                320
            ),
            'quick_templates' => $cleanTemplates,
        ];
    }
}
