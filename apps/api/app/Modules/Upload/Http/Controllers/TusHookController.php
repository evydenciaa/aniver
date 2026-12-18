<?php
declare(strict_types=1);

namespace App\Modules\Upload\Http\Controllers;

use App\Modules\Media\Services\StorageService;
use App\Modules\Upload\Services\UploadService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/**
 * Authenticated HTTP hook endpoint for tusd v2.
 * Protects all Tus operations with internal shared secret + per-file HMAC upload token.
 */
class TusHookController
{
    public function __construct(
        private readonly UploadService $uploads,
        private readonly StorageService $storage,
    ) {}

    public function handle(Request $request): JsonResponse
    {
        // Strict fail-closed: NEVER allow empty hook_secret
        $expectedSecret = (string) config('aniver.tus.hook_secret', '');
        $provided = (string) ($request->header('X-Tus-Hook-Secret') ?: $request->query('hook_secret', ''));
        if ($expectedSecret === '' || $provided === '' || !hash_equals($expectedSecret, $provided)) {
            return $this->reject(401, 'unauthorized_hook');
        }

        $hookName = (string) ($request->header('Hook-Name') ?: $request->input('Type', ''));
        $event = $request->input('Event', []);
        $upload = is_array($event['Upload'] ?? null) ? $event['Upload'] : [];
        $httpReq = is_array($event['HTTPRequest'] ?? null) ? $event['HTTPRequest'] : [];
        $meta = is_array($upload['MetaData'] ?? null) ? $upload['MetaData'] : [];
        $headers = is_array($httpReq['Header'] ?? null) ? $httpReq['Header'] : [];

        return match ($hookName) {
            'pre-create' => $this->preCreate($upload, $meta, $headers),
            'post-receive' => $this->postReceive($upload, $meta),
            'post-finish' => $this->postFinish($upload, $meta),
            'post-terminate' => $this->postTerminate($upload, $meta),
            default => response()->json(['ok' => true]),
        };
    }

    /**
     * Internal Nginx auth_request verifier for ALL Tus transport methods (POST/PATCH/HEAD/DELETE).
     * Requires either a valid per-file HMAC upload token matching the target file ID or an active
     * authenticated admin/operator session with ownership of the target upload file.
     */
    public function authorizeTransport(Request $request): Response
    {
        $origMethod = strtoupper((string) ($request->header('X-Original-Method') ?: $request->method()));
        if ($origMethod === 'OPTIONS') {
            return response('', 204);
        }

        $origUri = (string) ($request->header('X-Original-URI') ?: $request->getRequestUri());
        $path = (string) (parse_url($origUri, PHP_URL_PATH) ?? '');
        $endpoint = rtrim((string) config('aniver.tus.public_endpoint', '/api/admin/uploads/tus'), '/');
        $fileIdInPath = null;
        if ($endpoint !== '' && str_starts_with($path, $endpoint.'/')) {
            $rest = trim(substr($path, strlen($endpoint) + 1), '/');
            if ($rest !== '') {
                $fileIdInPath = explode('/', $rest)[0];
            }
        }

        // 1. Verify per-file HMAC upload token when provided
        $token = (string) $request->header('X-Aniver-Upload-Token', '');
        if ($token !== '') {
            $claims = $this->uploads->verifyToken($token);
            if ($claims === null) {
                return response()->json(['error' => 'invalid_upload_token'], 401);
            }
            $claimedFileId = (string) ($claims['f'] ?? '');
            if ($claimedFileId === '') {
                return response()->json(['error' => 'invalid_upload_token'], 401);
            }
            if ($fileIdInPath !== null && !hash_equals($claimedFileId, $fileIdInPath)) {
                return response()->json(['error' => 'upload_file_mismatch'], 403);
            }

            $file = DB::table('upload_files')
                ->where('public_id', $claimedFileId)
                ->where('event_id', (int) ($claims['e'] ?? 0))
                ->where('actor_id', (int) ($claims['a'] ?? 0))
                ->first(['id', 'state', 'expires_at']);

            if ($file === null) {
                return response()->json(['error' => 'upload_file_unauthorized'], 403);
            }
            if ($file->expires_at !== null && Carbon::parse((string) $file->expires_at)->lte(now())) {
                return response()->json(['error' => 'upload_file_expired'], 403);
            }
            if (!in_array((string) $file->state, ['selected', 'uploading', 'failed'], true)) {
                return response()->json(['error' => 'upload_file_terminal'], 403);
            }

            return response('', 204);
        }

        // 2. Fallback: active authenticated admin/operator session cookie (with ownership check on file paths)
        $actor = $request->user();
        if ($actor === null || !$actor->active || !in_array((string) $actor->role, ['admin', 'operator'], true)) {
            return response()->json(['error' => 'unauthorized_tus_transport'], 401);
        }

        if ($fileIdInPath !== null) {
            $file = DB::table('upload_files')
                ->where('public_id', $fileIdInPath)
                ->first(['id', 'actor_id', 'state', 'expires_at']);

            if ($file === null) {
                return response()->json(['error' => 'upload_file_not_found'], 403);
            }
            if ((int) $file->actor_id !== (int) $actor->id && $actor->role !== 'admin') {
                return response()->json(['error' => 'forbidden'], 403);
            }
            if ($file->expires_at !== null && Carbon::parse((string) $file->expires_at)->lte(now())) {
                return response()->json(['error' => 'upload_file_expired'], 403);
            }
            if (!in_array((string) $file->state, ['selected', 'uploading', 'failed'], true)) {
                return response()->json(['error' => 'upload_file_terminal'], 403);
            }
        }

        return response('', 204);
    }

    private function preCreate(array $upload, array $meta, array $headers): JsonResponse
    {
        $token = $this->extractHeader($headers, 'X-Aniver-Upload-Token') ?: (string) ($meta['upload_token'] ?? '');
        $claims = $token !== '' ? $this->uploads->verifyToken($token) : null;
        if ($claims === null) {
            return $this->reject(401, 'invalid_upload_token');
        }

        $filePublicId = (string) ($meta['upload_file_id'] ?? $claims['f'] ?? '');
        if ($filePublicId === '' || $filePublicId !== (string) ($claims['f'] ?? '')) {
            return $this->reject(403, 'upload_file_mismatch');
        }

        $declaredSize = (int) ($upload['Size'] ?? -1);

        $outcome = DB::transaction(function () use ($filePublicId, $claims, $declaredSize): array {
            $file = DB::table('upload_files')
                ->where('public_id', $filePublicId)
                ->where('event_id', (int) $claims['e'])
                ->where('actor_id', (int) $claims['a'])
                ->lockForUpdate()
                ->first();

            if ($file === null) {
                return ['status' => 403, 'code' => 'upload_file_unauthorized'];
            }
            if ($file->expires_at !== null && Carbon::parse((string) $file->expires_at)->lte(now())) {
                return ['status' => 410, 'code' => 'upload_file_expired'];
            }
            if (!in_array((string) $file->state, ['selected', 'uploading', 'failed'], true)) {
                return ['status' => 409, 'code' => 'upload_file_terminal'];
            }
            if ($declaredSize !== (int) $file->declared_bytes) {
                return ['status' => 413, 'code' => 'declared_size_mismatch'];
            }

            DB::table('upload_files')->where('id', (int) $file->id)->update([
                'state' => 'uploading',
                'tus_id' => $filePublicId,
                'updated_at' => now(),
            ]);

            return ['status' => 200, 'code' => 'ok'];
        });

        if ($outcome['status'] !== 200) {
            return $this->reject($outcome['status'], $outcome['code']);
        }

        return response()->json([
            'ChangeFileInfo' => [
                'ID' => $filePublicId,
            ],
        ]);
    }

    private function postReceive(array $upload, array $meta): JsonResponse
    {
        $filePublicId = (string) ($upload['ID'] ?? $meta['upload_file_id'] ?? '');
        $offset = (int) ($upload['Offset'] ?? 0);
        $size = (int) ($upload['Size'] ?? 0);
        // Skip redundant DB write on the final chunk: post-finish runs immediately afterwards and sets received_bytes + state.
        if ($filePublicId !== '' && $offset > 0 && ($size <= 0 || $offset < $size)) {
            DB::table('upload_files')
                ->where('public_id', $filePublicId)
                ->whereIn('state', ['selected', 'uploading'])
                ->update([
                    'state' => 'uploading',
                    'received_bytes' => $offset,
                    'updated_at' => now(),
                ]);
        }

        return response()->json(['ok' => true]);
    }

    private function postFinish(array $upload, array $meta): JsonResponse
    {
        $filePublicId = (string) ($upload['ID'] ?? $meta['upload_file_id'] ?? '');
        if ($filePublicId === '') {
            return $this->reject(400, 'missing_upload_id');
        }

        $tusPath = (string) ($upload['Storage']['Path'] ?? '');
        if ($tusPath === '' || !is_file($tusPath)) {
            $tusDir = rtrim((string) config('aniver.tus.storage_dir'), '/\\');
            $tusPath = $tusDir.DIRECTORY_SEPARATOR.basename($filePublicId);
        }

        try {
            $res = $this->uploads->finalizeUploadedFile($filePublicId, $tusPath, (string) ($upload['ID'] ?? $filePublicId));

            return response()->json(['ok' => true, 'result' => $res]);
        } catch (Throwable $e) {
            return $this->reject(422, 'finalize_failed:'.mb_substr($e->getMessage(), 0, 120));
        }
    }

    private function postTerminate(array $upload, array $meta): JsonResponse
    {
        $filePublicId = (string) ($upload['ID'] ?? $meta['upload_file_id'] ?? '');
        if ($filePublicId !== '') {
            $batchId = null;
            DB::transaction(function () use ($filePublicId, &$batchId): void {
                $file = DB::table('upload_files')
                    ->where('public_id', $filePublicId)
                    ->whereIn('state', ['selected', 'uploading', 'failed'])
                    ->lockForUpdate()
                    ->first();
                if ($file !== null) {
                    $batchId = (int) $file->batch_id;
                    DB::table('upload_files')->where('id', (int) $file->id)->update([
                        'state' => 'canceled',
                        'updated_at' => now(),
                    ]);
                    $this->storage->releaseQuota((int) $file->event_id, (int) $file->declared_bytes);
                }
            });
            if ($batchId !== null) {
                UploadService::syncBatchState($batchId);
            }
        }

        return response()->json(['ok' => true]);
    }

    private function extractHeader(array $headers, string $name): string
    {
        $lower = strtolower($name);
        foreach ($headers as $k => $vals) {
            if (strtolower((string) $k) === $lower) {
                return is_array($vals) ? (string) ($vals[0] ?? '') : (string) $vals;
            }
        }

        return '';
    }

    private function reject(int $status, string $code): JsonResponse
    {
        return response()->json([
            'RejectUpload' => true,
            'HTTPResponse' => [
                'StatusCode' => $status,
                'Body' => json_encode(['error' => $code]),
                'Header' => ['Content-Type' => 'application/json'],
            ],
        ], 200);
    }
}
