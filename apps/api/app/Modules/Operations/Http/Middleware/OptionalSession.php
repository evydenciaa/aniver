<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Middleware;

use Closure;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Http\Request;
use Illuminate\Session\Middleware\StartSession;
use Symfony\Component\HttpFoundation\Response;

/**
 * Only starts session on public read endpoints if an operator session cookie is already present.
 * Prevents 300+ anonymous guests polling the gallery/wall from creating throwaway Redis sessions.
 */
class OptionalSession
{
    public function handle(Request $request, Closure $next): Response
    {
        $cookieName = (string) config('session.cookie', 'aniver_session');
        if (!$request->cookies->has($cookieName)) {
            return $next($request);
        }

        return app(EncryptCookies::class)->handle(
            $request,
            static fn (Request $req): Response => app(StartSession::class)->handle($req, $next)
        );
    }
}
