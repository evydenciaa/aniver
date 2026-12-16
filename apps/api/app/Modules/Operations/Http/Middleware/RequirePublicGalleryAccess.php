<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Middleware;

use App\Modules\Operations\Models\Event;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class RequirePublicGalleryAccess
{
    public function handle(Request $request, Closure $next): Response
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        if ($event->access_mode === 'public_link') {
            return $next($request);
        }

        $user = $request->user();
        if ($user !== null && $user->active) {
            return $next($request);
        }

        return response()->json([
            'error' => 'gallery_private',
            'access_mode' => $event->access_mode,
        ], 403);
    }
}
