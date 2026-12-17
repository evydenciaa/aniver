<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

/**
 * Assigns or propagates a sanitized X-Request-Id correlation identifier
 * across the entire request lifecycle so every audit log entry can be traced end-to-end.
 */
class AssignCorrelationId
{
    public function handle(Request $request, Closure $next): Response
    {
        $incoming = (string) $request->header('X-Request-Id', '');
        $cid = preg_match('/^[A-Za-z0-9._-]{8,64}$/', $incoming)
            ? $incoming
            : 'req-'.strtolower((string) Str::ulid());

        app()->instance('aniver.correlation_id', $cid);

        /** @var Response $response */
        $response = $next($request);
        $response->headers->set('X-Request-Id', $cid);

        return $response;
    }
}
