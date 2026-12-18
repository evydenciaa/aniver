<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class RequireRole
{
    public function handle(Request $request, Closure $next, string ...$roles): Response
    {
        $user = $request->user();
        if ($user === null || !$user->active) {
            return response()->json(['error' => 'unauthenticated'], 401);
        }

        if ($roles !== [] && !$user->hasAnyRole($roles)) {
            return response()->json(['error' => 'forbidden'], 403);
        }

        return $next($request);
    }
}
