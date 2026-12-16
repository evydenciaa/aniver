<?php
declare(strict_types=1);

namespace App\Modules\Operations\Models;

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
}
