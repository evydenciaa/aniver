<?php
declare(strict_types=1);

namespace App\Modules\Upload\Http\Controllers;

use App\Modules\Media\Services\StorageService;
use App\Modules\Upload\Services\UploadService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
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
        $expectedSecret = (string) config('aniver.tus.hook_secret');
        $provided = (string) ($request->header('X-Tus-Hook-Secret') ?: $request->query('hook_secret', ''));
        if ($expectedSecret !== '' && !hash_equals($expectedSecret, $provided)) {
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

        $file = DB::table('upload_files')
            ->where('public_id', $filePublicId)
            ->where('event_id', (int) $claims['e'])
            ->where('actor_id', (int) $claims['a'])
            ->first();

        if ($file === null) {
            return $this->reject(403, 'upload_file_unauthorized');
        }
        if (in_array($file->state, ['canceled', 'published'], true)) {
            return $this->reject(409, 'upload_file_terminal');
        }

        $declaredSize = (int) ($upload['Size'] ?? -1);
        if ($declaredSize !== (int) $file->declared_bytes) {
            return $this->reject(413, 'declared_size_mismatch');
        }

        DB::table('upload_files')->where('id', (int) $file->id)->update([
            'state' => 'uploading',
            'tus_id' => $filePublicId,
            'updated_at' => now(),
        ]);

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
            DB::transaction(function () use ($filePublicId): void {
                $file = DB::table('upload_files')
                    ->where('public_id', $filePublicId)
                    ->whereIn('state', ['selected', 'uploading'])
                    ->lockForUpdate()
                    ->first();
                if ($file !== null) {
                    DB::table('upload_files')->where('id', (int) $file->id)->update([
                        'state' => 'canceled',
                        'updated_at' => now(),
                    ]);
                    $this->storage->releaseQuota((int) $file->event_id, (int) $file->declared_bytes);
                }
            });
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
