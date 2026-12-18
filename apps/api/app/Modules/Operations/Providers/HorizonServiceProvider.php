<?php
declare(strict_types=1);

namespace App\Modules\Operations\Providers;

use Illuminate\Support\Facades\Gate;
use Laravel\Horizon\HorizonApplicationServiceProvider;

class HorizonServiceProvider extends HorizonApplicationServiceProvider
{
    protected function gate(): void
    {
        Gate::define('viewHorizon', static function ($user = null): bool {
            return $user !== null && $user->active && $user->role === 'admin';
        });
    }
}
