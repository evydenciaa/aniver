<?php
declare(strict_types=1);

namespace App\Modules\Operations\Models;

use App\Modules\Operations\Services\EventCacheService;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Throwable;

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
            $id = (int) $event->id;
            $slug = (string) $event->slug;
            DB::afterCommit(static function () use ($id, $slug): void {
                try {
                    app(EventCacheService::class)->invalidate($id, $slug);
                } catch (Throwable) {
                    // Never fail an already-committed model save on transient cache error
                }
            });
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
        $pres = is_array($cfg['presentation'] ?? null) ? $cfg['presentation'] : [];
        $presGal = is_array($pres['gallery'] ?? null) ? $pres['gallery'] : [];
        $presWall = is_array($pres['wall'] ?? null) ? $pres['wall'] : [];
        $copy = is_array($cfg['copy'] ?? null) ? $cfg['copy'] : [];
        $venue = is_array($ev['venue'] ?? null) ? $ev['venue'] : [];

        $honorees = [];
        foreach (array_slice(is_array($ev['honorees'] ?? null) ? $ev['honorees'] : [], 0, 2) as $h) {
            if (!is_array($h)) {
                continue;
            }
            $name = trim(mb_substr((string) ($h['name'] ?? ''), 0, 80));
            if ($name === '') {
                continue;
            }
            $honorees[] = [
                'name' => $name,
                'age' => is_int($h['age'] ?? null) ? $h['age'] : (is_numeric($h['age'] ?? null) ? (int) $h['age'] : null),
                'accent' => in_array($h['accent'] ?? '', ['navy', 'wine'], true) ? $h['accent'] : 'navy',
            ];
        }

        $showDate = array_key_exists('showDate', $presGal) ? (bool) $presGal['showDate'] : true;
        $showTime = array_key_exists('showTime', $presGal) ? (bool) $presGal['showTime'] : false;
        $showVenue = array_key_exists('showVenue', $presGal) ? (bool) $presGal['showVenue'] : false;
        $wallShowDate = array_key_exists('showDate', $presWall) ? (bool) $presWall['showDate'] : true;
        $wallShowVenue = array_key_exists('showVenue', $presWall) ? (bool) $presWall['showVenue'] : false;
        $wallShowQr = array_key_exists('showQr', $presWall) ? (bool) $presWall['showQr'] : true;
        $presSettings = $this->presentationSettings();

        $venueName = is_string($venue['name'] ?? null) && trim($venue['name']) !== ''
            ? mb_substr(trim($venue['name']), 0, 120)
            : null;

        return [
            'title' => mb_substr((string) ($ev['title'] ?? $this->name), 0, 150),
            'subtitle' => mb_substr((string) ($presGal['subtitle'] ?? 'Dois aniversários, uma celebração especial.'), 0, 180),
            'honorees' => $honorees,
            'startsAt' => is_string($ev['startsAt'] ?? null) && trim($ev['startsAt']) !== '' ? $ev['startsAt'] : null,
            'endsAt' => is_string($ev['endsAt'] ?? null) && trim($ev['endsAt']) !== '' ? $ev['endsAt'] : null,
            'timezone' => is_string($ev['timezone'] ?? null) ? $ev['timezone'] : 'America/Sao_Paulo',
            'state' => $this->state,
            // Venue name is only projected publicly when explicitly enabled by admin; address is NEVER public by default.
            'venueName' => ($showVenue || $wallShowVenue) ? $venueName : null,
            'presentation' => [
                'showDate' => $showDate,
                'showTime' => $showTime,
                'showVenue' => $showVenue,
                'wallShowDate' => $wallShowDate,
                'wallShowVenue' => $wallShowVenue,
                'wallShowQr' => $wallShowQr,
                'wallPresentationShowTimer' => $presSettings['show_timer_on_wall'],
                'wallPresentationShowProgress' => $presSettings['show_progress_on_wall'],
            ],
            'copy' => [
                'waiting' => mb_substr((string) ($copy['waiting'] ?? 'Os melhores momentos estão chegando.'), 0, 180),
                'ended' => mb_substr((string) ($copy['ended'] ?? 'Obrigado por celebrar com a gente!'), 0, 180),
                'invitationNote' => mb_substr((string) ($copy['invitationNote'] ?? 'Será uma alegria celebrar com você!'), 0, 180),
                'empty' => mb_substr((string) ($copy['empty'] ?? 'As primeiras fotos da festa aparecerão aqui.'), 0, 180),
                'featured' => mb_substr((string) ($copy['featured'] ?? 'Momentos especiais'), 0, 80),
            ],
        ];
    }

    public function adminBrandingProjection(): array
    {
        $cfg = is_array($this->theme_json) ? $this->theme_json : [];
        $ev = is_array($cfg['event'] ?? null) ? $cfg['event'] : [];
        $venue = is_array($ev['venue'] ?? null) ? $ev['venue'] : [];
        $pub = $this->publicProjection();

        return [
            'branding_revision' => (int) ($this->branding_revision ?? 0),
            'title' => $pub['title'],
            'subtitle' => $pub['subtitle'],
            'honorees' => $pub['honorees'],
            'starts_at' => $pub['startsAt'],
            'venue_name' => is_string($venue['name'] ?? null) ? $venue['name'] : '',
            'venue_address' => is_string($venue['address'] ?? null) ? $venue['address'] : '',
            'show_date' => $pub['presentation']['showDate'],
            'show_time' => $pub['presentation']['showTime'],
            'show_venue' => $pub['presentation']['showVenue'],
            'wall_show_date' => $pub['presentation']['wallShowDate'],
            'wall_show_venue' => $pub['presentation']['wallShowVenue'],
            'wall_show_qr' => $pub['presentation']['wallShowQr'],
            'copy_waiting' => $pub['copy']['waiting'],
            'copy_ended' => $pub['copy']['ended'],
            'copy_invitation' => $pub['copy']['invitationNote'],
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

    /**
     * Server-side interactive presentation settings (includes sensitive authorized_phone/lids).
     * NEVER expose directly to public endpoints or non-admin users.
     *
     * @return array{whatsapp_enabled:bool,authorized_phone:string,authorized_lids:array<int,string>,identity_synced_at:?string,default_ttl_minutes:int,default_duration_seconds:int}
     */
    public function presentationSettings(): array
    {
        $cfg = is_array($this->theme_json) ? $this->theme_json : [];
        $wp = is_array($cfg['wall_presentations'] ?? null) ? $cfg['wall_presentations'] : [];

        $enabled = array_key_exists('whatsapp_enabled', $wp)
            ? (bool) $wp['whatsapp_enabled']
            : (bool) config('aniver.wall_presentations.whatsapp_enabled', false);

        $rawPhone = is_string($wp['authorized_phone'] ?? null) && trim($wp['authorized_phone']) !== ''
            ? $wp['authorized_phone']
            : (string) config('aniver.wall_presentations.authorized_phone', '');
        $phoneDigits = preg_replace('/\D+/', '', $rawPhone) ?? '';
        if (strlen($phoneDigits) === 10 || strlen($phoneDigits) === 11) {
            $phoneDigits = '55'.$phoneDigits;
        }

        $envLids = (array) config('aniver.wall_presentations.authorized_lids', []);
        $dbLids = is_array($wp['authorized_lids'] ?? null) ? $wp['authorized_lids'] : [];
        $lids = [];
        foreach (array_merge($envLids, $dbLids) as $lid) {
            if (!is_string($lid)) {
                continue;
            }
            $clean = trim($lid);
            if ($clean !== '' && preg_match('/^[0-9]+@lid$/D', $clean)) {
                $lids[$clean] = true;
            }
        }

        $ttl = (int) ($wp['default_ttl_minutes'] ?? config('aniver.wall_presentations.default_ttl_minutes', 30));
        $ttl = max(5, min(1440, $ttl));
        $defaultSec = (int) ($wp['default_duration_seconds'] ?? config('aniver.wall_presentations.default_duration_seconds', 30));
        $defaultSec = max(1, min(120, $defaultSec));
        $showTimerOnWall = array_key_exists('show_timer_on_wall', $wp)
            ? (bool) $wp['show_timer_on_wall']
            : (bool) config('aniver.wall_presentations.show_timer_on_wall', false);
        $showProgressOnWall = array_key_exists('show_progress_on_wall', $wp)
            ? (bool) $wp['show_progress_on_wall']
            : (bool) config('aniver.wall_presentations.show_progress_on_wall', false);

        return [
            'whatsapp_enabled' => $enabled,
            'authorized_phone' => $phoneDigits,
            'authorized_lids' => array_keys($lids),
            'identity_synced_at' => is_string($wp['identity_synced_at'] ?? null) ? $wp['identity_synced_at'] : null,
            'default_ttl_minutes' => $ttl,
            'default_duration_seconds' => $defaultSec,
            'show_timer_on_wall' => $showTimerOnWall,
            'show_progress_on_wall' => $showProgressOnWall,
        ];
    }

    /**
     * Sanitized admin projection of presentation settings (masks phone digits, omits raw LIDs).
     */
    public function adminPresentationSettings(): array
    {
        $s = $this->presentationSettings();
        $phone = $s['authorized_phone'];
        $masked = strlen($phone) >= 4 ? '••••'.substr($phone, -4) : null;

        return [
            'whatsapp_enabled' => $s['whatsapp_enabled'],
            'authorized_phone_configured' => $phone !== '',
            'authorized_phone_masked' => $masked,
            'authorized_lids_count' => count($s['authorized_lids']),
            'identity_synced_at' => $s['identity_synced_at'],
            'default_ttl_minutes' => $s['default_ttl_minutes'],
            'default_duration_seconds' => $s['default_duration_seconds'],
            'show_timer_on_wall' => $s['show_timer_on_wall'],
            'show_progress_on_wall' => $s['show_progress_on_wall'],
        ];
    }
}
