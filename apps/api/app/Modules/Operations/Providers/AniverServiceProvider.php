<?php
declare(strict_types=1);

namespace App\Modules\Operations\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use RuntimeException;

class AniverServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        //
    }

    public function boot(): void
    {
        $this->validateRuntimeConfiguration();

        if ($this->app->runningInConsole()) {
            $this->commands([
                \App\Modules\Operations\Console\BootstrapEventCommand::class,
                \App\Modules\Operations\Console\ReconcileCommand::class,
            ]);
        }

        RateLimiter::for('login', static fn (Request $request) => Limit::perMinute(15)->by((string) $request->ip()));
        // Shared venue Wi-Fi NAT can have 300+ guests behind one public IP
        RateLimiter::for('public-api', static fn (Request $request) => Limit::perMinute(6000)->by((string) $request->ip()));
        RateLimiter::for('webhook', static fn (Request $request) => Limit::perMinute(1200)->by((string) $request->ip()));
    }

    private function validateRuntimeConfiguration(): void
    {
        if ($this->app->runningUnitTests()) {
            return;
        }

        $mode = (string) config('aniver.mode');
        if ($mode !== 'production') {
            throw new RuntimeException('ANIVER API requires ANIVER_MODE=production (fail-closed).');
        }

        $env = (string) config('aniver.environment');
        if (in_array($env, ['production', 'staging'], true)) {
            if (empty(config('app.key'))) {
                throw new RuntimeException('APP_KEY is required.');
            }
            if ((string) config('database.default') !== 'pgsql') {
                throw new RuntimeException('PostgreSQL (pgsql) is required in staging/production.');
            }
            if (empty(config('aniver.tus.hook_secret'))) {
                throw new RuntimeException('TUS_HOOK_SECRET is required in staging/production.');
            }
        }
    }
}
