<?php

use App\Modules\Operations\Http\Middleware\AssignCorrelationId;
use App\Modules\Operations\Http\Middleware\EnforceApiSecurityHeaders;
use App\Modules\Operations\Http\Middleware\RequireRole;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        channels: __DIR__.'/../routes/channels.php',
        apiPrefix: 'api',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->trustProxies(at: '*');
        $middleware->prepend(AssignCorrelationId::class);
        $middleware->statefulApi();
        $middleware->append(EnforceApiSecurityHeaders::class);
        $middleware->alias([
            'role' => RequireRole::class,
        ]);
        $middleware->validateCsrfTokens(except: [
            'api/webhooks/evolution-go',
            'api/internal/tus/hooks',
            'api/wall/pair',
            'api/wall/heartbeat',
            'api/wall/playback',
            'api/wall/commands/*',
            'api/wall/presentations/*',
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(function (Request $request, Throwable $e): bool {
            return $request->is('api/*') || $request->expectsJson();
        });
        $exceptions->render(function (NotFoundHttpException $e, Request $request) {
            if ($request->is('api/*')) {
                return response()->json(['error' => 'not_found'], 404);
            }
            return null;
        });
    })
    ->create();
