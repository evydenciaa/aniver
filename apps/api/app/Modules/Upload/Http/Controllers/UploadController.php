<?php
declare(strict_types=1);

namespace App\Modules\Upload\Http\Controllers;

use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Support\TimestampFormatter;
use App\Modules\Upload\Services\UploadService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class UploadController
{
    public function __construct(
        private readonly UploadService $uploads,
        private readonly StorageService $storage,
        private readonly ProjectionBuilder $projections,
    ) {}

    public function createBatch(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $data = $request->validate([
            'operation_id' => ['required', 'string', 'max:120'],
            'policy' => ['nullable', 'in:auto_publish,manual_review'],
            'wall_only' => ['nullable', 'boolean'],
        ]);

        $actor = $request->user();
        // Direct automatic publication (no manual review queue)
        $policy = $data['policy'] ?? ($event->manual_auto_publish ? 'auto_publish' : 'auto_publish');
        $wallOnly = (bool) ($data['wall_only'] ?? false);

        $batch = DB::transaction(function () use ($event, $actor, $data, $policy, $wallOnly) {
            $existing = DB::table('upload_batches')
                ->where('event_id', $event->id)
                ->where('actor_id', $actor->id)
                ->where('operation_id', $data['operation_id'])
                ->first();

            if ($existing !== null) {
                return $existing;
            }

            $publicId = strtolower((string) Str::ulid());
            $id = DB::table('upload_batches')->insertGetId([
                'public_id' => $publicId,
                'event_id' => $event->id,
                'actor_id' => $actor->id,
                'operation_id' => $data['operation_id'],
                'policy' => $policy,
                'wall_only' => $wallOnly,
                'state' => 'open',
                'declared_files' => 0,
                'declared_bytes' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return DB::table('upload_batches')->where('id', $id)->first();
        });

        return response()->json([
            'batch' => [
                'id' => $batch->public_id,
                'policy' => $batch->policy,
                'wall_only' => (bool) ($batch->wall_only ?? false),
                'state' => $batch->state,
                'tus_endpoint' => (string) config('aniver.tus.public_endpoint', '/api/admin/uploads/tus'),
                'limits' => [
                    'max_batch_files' => (int) config('aniver.limits.max_batch_files'),
                    'max_image_bytes' => (int) config('aniver.limits.max_image_bytes'),
                    'max_video_bytes' => (int) config('aniver.limits.max_video_bytes'),
                    'quota_remaining_bytes' => max(0, (int) $event->quota_bytes - (int) $event->used_bytes),
                ],
            ],
        ], 201);
    }

    public function registerFiles(Request $request, string $batchPublicId): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $actor = $request->user();
        $batch = DB::table('upload_batches')
            ->where('public_id', $batchPublicId)
            ->where('event_id', $event->id)
            ->first();

        if ($batch === null) {
            return response()->json(['error' => 'batch_not_found'], 404);
        }
        if ((int) $batch->actor_id !== (int) $actor->id && $actor->role !== 'admin') {
            return response()->json(['error' => 'forbidden'], 403);
        }

        $data = $request->validate([
            'files' => ['required', 'array', 'min:1', 'max:500'],
            'files.*.client_file_id' => ['required', 'string', 'max:120'],
            'files.*.name' => ['required', 'string', 'max:255'],
            'files.*.kind' => ['required', 'in:image,video'],
            'files.*.mime' => ['nullable', 'string', 'max:120'],
            'files.*.bytes' => ['required', 'integer', 'min:1'],
            'files.*.wall_only' => ['nullable', 'boolean'],
        ]);

        $maxFiles = (int) config('aniver.limits.max_batch_files', 500);
        $maxImage = (int) config('aniver.limits.max_image_bytes');
        $maxVideo = (int) config('aniver.limits.max_video_bytes');
        $ttl = (int) config('aniver.limits.upload_file_ttl_seconds', 86400);

        $accepted = [];
        $rejected = [];

        DB::transaction(function () use ($event, $actor, $batch, $data, $maxFiles, $maxImage, $maxVideo, $ttl, &$accepted, &$rejected): void {
            $lockedBatch = DB::table('upload_batches')->where('id', (int) $batch->id)->lockForUpdate()->first();
            $currentCount = (int) DB::table('upload_files')->where('batch_id', (int) $batch->id)->count();

            foreach ($data['files'] as $item) {
                $existing = DB::table('upload_files')
                    ->where('batch_id', (int) $batch->id)
                    ->where('client_file_id', $item['client_file_id'])
                    ->first();

                if ($existing !== null) {
                    $accepted[] = [
                        'id' => $existing->public_id,
                        'client_file_id' => $existing->client_file_id,
                        'state' => $existing->state,
                        'wall_only' => (bool) ($existing->wall_only ?? false),
                        'received_bytes' => (int) $existing->received_bytes,
                        'declared_bytes' => (int) $existing->declared_bytes,
                        'tus_id' => $existing->tus_id,
                        'upload_token' => $this->uploads->signToken($event->id, (int) $actor->id, (string) $batch->public_id, (string) $existing->public_id),
                    ];
                    continue;
                }

                $limit = $item['kind'] === 'video' ? $maxVideo : $maxImage;
                if ($currentCount >= $maxFiles) {
                    $rejected[] = ['client_file_id' => $item['client_file_id'], 'code' => 'batch_limit', 'status' => 413];
                    continue;
                }
                if ((int) $item['bytes'] > $limit) {
                    $rejected[] = ['client_file_id' => $item['client_file_id'], 'code' => 'file_too_large', 'status' => 413];
                    continue;
                }
                if (!$this->storage->reserveQuota($event->id, (int) $item['bytes'])) {
                    $rejected[] = ['client_file_id' => $item['client_file_id'], 'code' => 'quota_exceeded', 'status' => 429];
                    continue;
                }

                $filePublicId = strtolower((string) Str::ulid());
                $fileWallOnly = array_key_exists('wall_only', $item)
                    ? (bool) $item['wall_only']
                    : (bool) ($lockedBatch->wall_only ?? false);
                DB::table('upload_files')->insert([
                    'public_id' => $filePublicId,
                    'batch_id' => (int) $batch->id,
                    'event_id' => $event->id,
                    'actor_id' => (int) $actor->id,
                    'client_file_id' => $item['client_file_id'],
                    'original_name_private' => mb_substr(basename(str_replace('\\', '/', $item['name'])), 0, 255),
                    'declared_kind' => $item['kind'],
                    'declared_mime' => $item['mime'] ?? null,
                    'declared_bytes' => (int) $item['bytes'],
                    'received_bytes' => 0,
                    'wall_only' => $fileWallOnly,
                    'state' => 'selected',
                    'expires_at' => now()->addSeconds($ttl),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $currentCount++;
                DB::table('upload_batches')->where('id', (int) $lockedBatch->id)->update([
                    'declared_files' => $currentCount,
                    'declared_bytes' => DB::raw('declared_bytes + '.((int) $item['bytes'])),
                    'state' => 'uploading',
                    'updated_at' => now(),
                ]);

                $accepted[] = [
                    'id' => $filePublicId,
                    'client_file_id' => $item['client_file_id'],
                    'state' => 'selected',
                    'wall_only' => $fileWallOnly,
                    'received_bytes' => 0,
                    'declared_bytes' => (int) $item['bytes'],
                    'tus_id' => null,
                    'upload_token' => $this->uploads->signToken($event->id, (int) $actor->id, (string) $batch->public_id, $filePublicId),
                ];
            }
        });

        $status = $accepted === [] && $rejected !== []
            ? (int) ($rejected[0]['status'] ?? 422)
            : 201;

        $resp = response()->json([
            'batch_id' => $batchPublicId,
            'accepted' => $accepted,
            'rejected' => $rejected,
        ], $status);

        if ($status === 429) {
            $resp->header('Retry-After', '10');
        }

        return $resp;
    }

    public function showBatch(Request $request, string $batchPublicId): JsonResponse
    {
        $event = Event::current();
        $actor = $request->user();
        $batch = DB::table('upload_batches')
            ->where('public_id', $batchPublicId)
            ->where('event_id', $event?->id ?? 0)
            ->first();

        if ($batch === null) {
            return response()->json(['error' => 'batch_not_found'], 404);
        }
        if ((int) $batch->actor_id !== (int) $actor->id && $actor->role !== 'admin') {
            return response()->json(['error' => 'forbidden'], 403);
        }

        $files = DB::table('upload_files')
            ->leftJoin('media_sources', 'media_sources.upload_file_id', '=', 'upload_files.id')
            ->leftJoin('media', 'media.source_id', '=', 'media_sources.id')
            ->leftJoin('media_editorial', 'media_editorial.media_id', '=', 'media.id')
            ->where('upload_files.batch_id', (int) $batch->id)
            ->orderBy('upload_files.id')
            ->select([
                'upload_files.public_id',
                'upload_files.client_file_id',
                'upload_files.original_name_private',
                'upload_files.declared_kind',
                'upload_files.declared_bytes',
                'upload_files.received_bytes',
                'upload_files.wall_only',
                'upload_files.state',
                'upload_files.error_code',
                'upload_files.error_message',
                'upload_files.tus_id',
                'media.public_id as media_id',
                'media.deleted_at as media_deleted_at',
                'media.processing_status',
                'media.safety_status',
                'media.active_generation',
                'media_editorial.hidden as media_hidden',
                'media_editorial.featured as media_featured',
                'media_editorial.revision as editorial_revision',
            ])
            ->get()
            ->map(function ($f) {
                $isDeleted = $f->media_deleted_at !== null;
                $thumb = null;
                if (!$isDeleted && $f->media_id && $f->processing_status === 'ready') {
                    $vk = $f->declared_kind === 'video' ? 'poster_320' : 'thumb_320';
                    $thumb = $this->projections->variantUrl((string) $f->media_id, $vk, (int) $f->active_generation);
                }

                return [
                    'id' => $f->public_id,
                    'client_file_id' => $f->client_file_id,
                    'name' => $f->original_name_private,
                    'kind' => $f->declared_kind,
                    'declared_bytes' => (int) $f->declared_bytes,
                    'received_bytes' => (int) $f->received_bytes,
                    'wall_only' => (bool) ($f->wall_only ?? false),
                    'state' => $isDeleted ? 'deleted' : $f->state,
                    'error_code' => $isDeleted ? null : $f->error_code,
                    'error_message' => $isDeleted ? null : $f->error_message,
                    'tus_id' => $f->tus_id,
                    'media_id' => $isDeleted ? null : $f->media_id,
                    'processing_status' => $isDeleted ? 'deleted' : $f->processing_status,
                    'safety_status' => $isDeleted ? 'rejected' : $f->safety_status,
                    'hidden' => $isDeleted ? true : (bool) ($f->media_hidden ?? false),
                    'featured' => $isDeleted ? false : (bool) ($f->media_featured ?? false),
                    'editorial_revision' => (int) ($f->editorial_revision ?? 0),
                    'thumb_url' => $thumb,
                ];
            })
            ->values();

        return response()->json([
            'batch' => [
                'id' => $batch->public_id,
                'policy' => $batch->policy,
                'wall_only' => (bool) ($batch->wall_only ?? false),
                'state' => $batch->state,
                'declared_files' => (int) $batch->declared_files,
                'declared_bytes' => (int) $batch->declared_bytes,
            ],
            'files' => $files,
        ]);
    }

    public function listRecentBatches(Request $request): JsonResponse
    {
        $event = Event::current();
        $actor = $request->user();

        $query = DB::table('upload_batches')
            ->where('event_id', $event?->id ?? 0)
            ->orderByDesc('id')
            ->limit(15);

        if ($actor->role !== 'admin') {
            $query->where('actor_id', $actor->id);
        }

        return response()->json([
            'batches' => $query
                ->get(['public_id as id', 'policy', 'state', 'declared_files', 'declared_bytes', 'created_at'])
                ->map(static fn ($b) => [
                    'id' => (string) $b->id,
                    'policy' => (string) $b->policy,
                    'state' => (string) $b->state,
                    'declared_files' => (int) $b->declared_files,
                    'declared_bytes' => (int) $b->declared_bytes,
                    'created_at' => TimestampFormatter::toIso8601($b->created_at),
                ])
                ->values(),
        ]);
    }

    public function cancelFile(Request $request, string $filePublicId): JsonResponse
    {
        $event = Event::current();
        $actor = $request->user();

        $outcome = DB::transaction(function () use ($event, $actor, $filePublicId): array {
            $file = DB::table('upload_files')
                ->where('public_id', $filePublicId)
                ->where('event_id', $event?->id ?? 0)
                ->lockForUpdate()
                ->first();

            if ($file === null) {
                return ['status' => 404, 'body' => ['error' => 'upload_file_not_found']];
            }
            if ((int) $file->actor_id !== (int) $actor->id && $actor->role !== 'admin') {
                return ['status' => 403, 'body' => ['error' => 'forbidden']];
            }

            // Never delete published/finalized media by canceling transport!
            if (in_array((string) $file->state, ['published', 'received', 'processing'], true)) {
                return [
                    'status' => 409,
                    'body' => ['error' => 'already_finalized', 'state' => $file->state],
                ];
            }

            if ((string) $file->state === 'canceled') {
                return [
                    'status' => 200,
                    'batch_id' => (int) $file->batch_id,
                    'body' => ['id' => $filePublicId, 'state' => 'canceled', 'idempotent' => true],
                ];
            }

            $updated = DB::table('upload_files')
                ->where('id', (int) $file->id)
                ->whereIn('state', ['selected', 'uploading', 'failed'])
                ->update(['state' => 'canceled', 'updated_at' => now()]);

            if ($updated === 1) {
                $this->storage->releaseQuota((int) $file->event_id, (int) $file->declared_bytes);
            }

            return [
                'status' => 200,
                'batch_id' => (int) $file->batch_id,
                'body' => ['id' => $filePublicId, 'state' => 'canceled'],
            ];
        });

        if (isset($outcome['batch_id'])) {
            UploadService::syncBatchState((int) $outcome['batch_id']);
        }

        return response()->json($outcome['body'], (int) $outcome['status']);
    }
}
