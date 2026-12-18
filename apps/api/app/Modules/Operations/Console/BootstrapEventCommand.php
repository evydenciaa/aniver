<?php
declare(strict_types=1);

namespace App\Modules\Operations\Console;

use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Models\User;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

class BootstrapEventCommand extends Command
{
    protected $signature = 'aniver:bootstrap-event
        {--config= : Path to event JSON config}
        {--access-mode= : Override access_mode (private|public_link)}
        {--manual-auto-publish= : Override manual_auto_publish (0|1)}
        {--whatsapp-auto-publish= : Override whatsapp_auto_publish (0|1)}
        {--admin-user= : Optional admin username to ensure}
        {--admin-password= : Optional admin password (only for initial/E2E setup)}';

    protected $description = 'Idempotently bootstrap the single ANIVER event, counters, wall settings, and optional operator user.';

    public function handle(): int
    {
        $configPath = (string) ($this->option('config') ?: config('aniver.event_config_path'));
        $fallbackPath = base_path('../../config/event.example.json');
        $raw = null;
        if ($configPath !== '' && is_file($configPath)) {
            $raw = json_decode((string) file_get_contents($configPath), true);
        } elseif (is_file($fallbackPath)) {
            $raw = json_decode((string) file_get_contents($fallbackPath), true);
        }

        if (!is_array($raw)) {
            $raw = [
                'schemaVersion' => 1,
                'event' => ['title' => (string) config('aniver.event_name'), 'honorees' => []],
                'theme' => ['preset' => 'royal-duo', 'locale' => 'pt-BR'],
            ];
        }

        $envAccessMode = env('GALLERY_ACCESS_MODE');
        $accessMode = (string) ($this->option('access-mode')
            ?: ($envAccessMode !== null && $envAccessMode !== '' ? $envAccessMode : null)
            ?: ($raw['event']['galleryAccess'] ?? config('aniver.gallery_access_mode', 'private')));
        if (!in_array($accessMode, ['private', 'public_link'], true)) {
            $accessMode = 'private';
        }

        $manualAutoOpt = $this->option('manual-auto-publish');
        $manualAuto = $manualAutoOpt !== null
            ? filter_var($manualAutoOpt, FILTER_VALIDATE_BOOL)
            : (bool) config('aniver.manual_auto_publish', true);

        $waAutoOpt = $this->option('whatsapp-auto-publish');
        $waAuto = $waAutoOpt !== null
            ? filter_var($waAutoOpt, FILTER_VALIDATE_BOOL)
            : (bool) config('aniver.whatsapp_auto_publish', true);

        $slug = (string) config('aniver.event_slug', 'aniver-2026');
        $title = (string) ($raw['event']['title'] ?? config('aniver.event_name', 'Aniver Live'));

        $event = DB::transaction(function () use ($slug, $title, $accessMode, $manualAuto, $waAuto, $raw): Event {
            $existing = Event::query()->where('slug', $slug)->lockForUpdate()->first();
            if ($existing === null) {
                $event = Event::query()->create([
                    'slug' => $slug,
                    'name' => mb_substr($title, 0, 160),
                    'state' => 'active',
                    'access_mode' => $accessMode,
                    'manual_auto_publish' => $manualAuto,
                    'whatsapp_auto_publish' => $waAuto,
                    'branding_revision' => 1,
                    'theme_json' => $raw,
                    'quota_bytes' => (int) config('aniver.limits.event_quota_bytes'),
                    'used_bytes' => 0,
                ]);
            } else {
                $changed = $existing->theme_json !== $raw || $existing->name !== mb_substr($title, 0, 160);
                $existing->fill([
                    'name' => mb_substr($title, 0, 160),
                    'access_mode' => $accessMode,
                    'manual_auto_publish' => $manualAuto,
                    'whatsapp_auto_publish' => $waAuto,
                    'theme_json' => $raw,
                    'branding_revision' => $changed ? $existing->branding_revision + 1 : $existing->branding_revision,
                ])->save();
                $event = $existing;
            }

            DB::table('event_counters')->insertOrIgnore([
                'event_id' => $event->id,
                'last_published_seq' => 0,
                'last_change_seq' => 0,
                'last_feature_seq' => 0,
                'updated_at' => now(),
            ]);

            $wallCfg = is_array($raw['presentation']['wall'] ?? null) ? $raw['presentation']['wall'] : [];
            DB::table('wall_settings')->insertOrIgnore([
                'event_id' => $event->id,
                'revision' => 1,
                'mode' => 'live',
                'paused' => false,
                'feature_enabled' => true,
                'feature_interval' => max(1, min(30, (int) ($wallCfg['featureInterval'] ?? config('aniver.wall.feature_interval', 10)))),
                'feature_unit' => in_array($wallCfg['featureUnit'] ?? '', ['media', 'photo'], true) ? $wallCfg['featureUnit'] : 'media',
                'photo_seconds' => max(3, min(30, (int) ($wallCfg['photoSeconds'] ?? config('aniver.wall.photo_seconds', 6)))),
                'video_policy' => ($wallCfg['videoMuted'] ?? true) ? 'muted' : 'auto',
                'updated_at' => now(),
            ]);

            return $event;
        });

        $adminUser = (string) ($this->option('admin-user') ?: env('ANIVER_BOOTSTRAP_ADMIN_USER', ''));
        $adminPass = (string) ($this->option('admin-password') ?: env('ANIVER_BOOTSTRAP_ADMIN_PASSWORD', ''));
        if ($adminUser !== '' && $adminPass !== '') {
            User::query()->updateOrCreate(
                ['username' => $adminUser],
                [
                    'name' => 'Operador ANIVER',
                    'password' => Hash::make($adminPass),
                    'role' => 'admin',
                    'active' => true,
                ]
            );
            $this->info('Ensured admin operator account.');
        }

        $root = (string) config('aniver.media.storage_root');
        foreach (['originals' => 0700, 'variants' => 0755, 'spool/tus' => 0700, 'spool/whatsapp' => 0700, 'tmp' => 0700] as $dir => $mode) {
            $path = $root.DIRECTORY_SEPARATOR.$dir;
            @mkdir($path, $mode, true);
            @chmod($path, $mode);
        }

        $this->info("Event bootstrapped: {$event->slug} (access_mode={$event->access_mode}, manual_auto_publish=".($event->manual_auto_publish ? '1' : '0').')');

        return self::SUCCESS;
    }
}
