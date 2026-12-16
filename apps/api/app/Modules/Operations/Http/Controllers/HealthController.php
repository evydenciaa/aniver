<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Throwable;

class HealthController
{
    public function summary(): JsonResponse
    {
        $ready = $this->checkDependencies();
        $ok = $ready['database'] && $ready['redis'] && $ready['storage'];

        return response()->json([
            'status' => $ok ? 'ok' : 'degraded',
            'mode' => (string) config('aniver.mode'),
            'environment' => (string) config('aniver.environment'),
            'checks' => $ready,
        ], $ok ? 200 : 503);
    }

    public function live(): JsonResponse
    {
        return response()->json([
            'status' => 'live',
            'mode' => (string) config('aniver.mode'),
        ], 200);
    }

    public function ready(): JsonResponse
    {
        $checks = $this->checkDependencies();
        $ok = $checks['database'] && $checks['redis'] && $checks['storage'];

        return response()->json([
            'status' => $ok ? 'ready' : 'unavailable',
            'checks' => $checks,
        ], $ok ? 200 : 503);
    }

    private function checkDependencies(): array
    {
        $db = false;
        try {
            DB::select('SELECT 1');
            $db = true;
        } catch (Throwable) {
            $db = false;
        }

        $redis = false;
        try {
            $pong = Redis::connection('default')->ping();
            $redis = $pong === true || strtoupper((string) $pong) === 'PONG' || (is_object($pong) && strtoupper((string) $pong) === 'PONG');
        } catch (Throwable) {
            $redis = false;
        }

        $root = (string) config('aniver.media.storage_root');
        $storage = $root !== '' && (is_dir($root) || @mkdir($root, 0770, true)) && is_writable($root);

        return [
            'database' => $db,
            'redis' => $redis,
            'storage' => $storage,
        ];
    }
}
