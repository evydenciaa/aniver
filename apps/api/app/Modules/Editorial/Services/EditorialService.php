<?php
declare(strict_types=1);

namespace App\Modules\Editorial\Services;

use App\Modules\Media\Jobs\PurgeDeletedMediaJob;
use App\Modules\Media\Services\ProjectionBuilder;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\EventCacheService;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Presentations\Services\PresentationService;
use App\Modules\Processing\Jobs\ProcessMediaJob;
use App\Modules\Publication\Jobs\DispatchOutboxJob;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

/**
 * Editorial state transitions with idempotent operation_receipts, revision CAS,
 * strict lock ordering (event_counters -> media -> media_editorial), and audit trail.
 */
class EditorialService
{
    public function __construct(
        private readonly ProjectionBuilder $projections,
        private readonly AuditLogService $audit,
        private readonly EventCacheService $eventCache,
        private readonly SafeQueueDispatcher $dispatcher,
        private readonly PresentationService $presentations,
    ) {}

    public function mutate(
        int $eventId,
        string $mediaPublicId,
        int $actorId,
        string $operationId,
        string $action,
        ?int $expectedRevision = null,
    ): array {
        $requestHash = hash('sha256', json_encode([
            'media' => $mediaPublicId,
            'action' => $action,
            'expected_revision' => $expectedRevision,
        ], JSON_THROW_ON_ERROR));

        try {
            $result = DB::transaction(function () use ($eventId, $mediaPublicId, $actorId, $operationId, $action, $expectedRevision, $requestHash): array {
            // 1. Check idempotent receipt first
            $receipt = DB::table('operation_receipts')
                ->where('actor_id', $actorId)
                ->where('operation_id', $operationId)
                ->lockForUpdate()
                ->first();

            if ($receipt !== null) {
                if ($receipt->request_hash !== $requestHash) {
                    throw new RuntimeException('operation_id_conflict', 409);
                }

                return [
                    'replayed' => true,
                    'outbox_id' => null,
                    'reprocess_media_id' => null,
                    'reprocess_gen' => null,
                    'reprocess_queue' => null,
                    'payload' => json_decode((string) $receipt->result_json, true),
                ];
            }

            // 2. Strict lock ordering: event_counters -> media -> media_editorial
            $counter = DB::table('event_counters')
                ->where('event_id', $eventId)
                ->lockForUpdate()
                ->first();

            $media = DB::table('media')
                ->where('event_id', $eventId)
                ->where('public_id', $mediaPublicId)
                ->lockForUpdate()
                ->first();

            if ($media === null || $media->deleted_at !== null) {
                throw new RuntimeException('media_not_found', 404);
            }

            $editorial = DB::table('media_editorial')
                ->where('media_id', (int) $media->id)
                ->lockForUpdate()
                ->first();

            if ($editorial === null) {
                throw new RuntimeException('media_editorial_missing', 500);
            }

            if ($expectedRevision !== null && (int) $editorial->revision !== $expectedRevision) {
                throw new RuntimeException('revision_conflict:'.((int) $editorial->revision), 409);
            }

            $before = [
                'hidden' => (bool) $editorial->hidden,
                'featured' => (bool) $editorial->featured,
                'feature_sequence' => $editorial->feature_sequence !== null ? (int) $editorial->feature_sequence : null,
                'safety_status' => (string) $media->safety_status,
                'processing_status' => (string) $media->processing_status,
                'revision' => (int) $editorial->revision,
            ];

            $wasVisible = $media->first_published_at !== null
                && $media->processing_status === 'ready'
                && $media->safety_status === 'approved'
                && !$editorial->hidden;

            $nextHidden = (bool) $editorial->hidden;
            $nextFeatured = (bool) $editorial->featured;
            $nextFeatureSeq = $editorial->feature_sequence !== null ? (int) $editorial->feature_sequence : null;
            $nextSafety = (string) $media->safety_status;
            $nextRevision = (int) $editorial->revision;
            $nextPubSeq = $media->published_sequence !== null ? (int) $media->published_sequence : null;
            $nextFirstPub = $media->first_published_at;
            $nextPubVer = (int) $media->public_version;
            $nextGen = (int) $media->active_generation;

            $lastPubSeq = (int) $counter->last_published_seq;
            $lastChangeSeq = (int) $counter->last_change_seq;
            $lastFeatureSeq = (int) $counter->last_feature_seq;
            $changedEditorial = false;
            $reprocessQueue = null;

            switch ($action) {
                case 'delete':
                    // Only terminal, quiescent work can be purged. Active work is never interrupted under a filesystem race.
                    if ($expectedRevision === null || !in_array($media->processing_status, ['ready', 'failed'], true)
                        || DB::table('processing_runs')->where('media_id', $media->id)
                            ->whereIn('state', ['pending', 'running', 'retrying'])->exists()) {
                        throw new RuntimeException('media_busy_delete', 409);
                    }
                    $nextHidden = true;
                    $nextFeatured = false;
                    $nextFeatureSeq = null;
                    $nextSafety = 'rejected';
                    $changedEditorial = true;
                    DB::table('media')->where('id', $media->id)->update(['deleted_at' => now()]);
                    // Preserve the inbox/source for provider redelivery dedupe; erase projections without deleting sequence rows.
                    DB::table('media_change_log')->where('media_id', $media->id)
                        ->update(['operation' => 'remove', 'projection_json' => null]);
                    DB::table('outbox')->where('event_id', $eventId)->where('kind', 'media.changed')
                        ->whereRaw("payload->>'public_id' = ?", [$mediaPublicId])
                        ->update(['payload' => DB::raw("jsonb_set(jsonb_set(jsonb_set(payload, '{operation}', to_jsonb('remove'::text)), '{media}', 'null'::jsonb), '{deleted}', 'true'::jsonb)")]);
                    DB::table('wall_commands')
                        ->where('event_id', $eventId)
                        ->where('action', 'show_now')
                        ->where('status', 'accepted')
                        ->whereRaw("payload_json->>'media_id' = ?", [$mediaPublicId])
                        ->update(['status' => 'expired', 'updated_at' => now()]);
                    $source = DB::table('media_sources')->where('id', $media->source_id)->first();
                    if ($source?->whatsapp_inbox_id !== null) {
                        DB::table('reaction_intents')->where('inbox_id', $source->whatsapp_inbox_id)
                            ->where('state', 'pending')->update(['state' => 'cancelled', 'updated_at' => now()]);
                    }
                    break;

                case 'hide':
                    if (!$nextHidden) {
                        $nextHidden = true;
                        $changedEditorial = true;
                    }
                    DB::table('wall_commands')
                        ->where('event_id', $eventId)
                        ->where('action', 'show_now')
                        ->where('status', 'accepted')
                        ->whereRaw("payload_json->>'media_id' = ?", [$mediaPublicId])
                        ->update(['status' => 'expired', 'updated_at' => now()]);
                    break;

                case 'restore':
                    if ($nextHidden) {
                        $nextHidden = false;
                        $changedEditorial = true;
                    }
                    // Restore NEVER approves quarantined or rejected media!
                    break;

                case 'feature':
                    if (!$nextFeatured) {
                        $nextFeatured = true;
                        $lastFeatureSeq++;
                        $nextFeatureSeq = $lastFeatureSeq;
                        $changedEditorial = true;
                    }
                    break;

                case 'unfeature':
                    if ($nextFeatured) {
                        $nextFeatured = false;
                        $nextFeatureSeq = null;
                        $changedEditorial = true;
                    }
                    break;

                case 'approve':
                    if (in_array($nextSafety, ['pending', 'quarantined'], true)) {
                        $nextSafety = 'approved';
                        $changedEditorial = true;
                    }
                    break;

                case 'reprocess':
                    $nextGen++;
                    $reprocessQueue = $media->media_type === 'video' ? 'video' : 'manual-photo';
                    DB::table('media')->where('id', (int) $media->id)->update([
                        'processing_status' => 'queued',
                        'active_generation' => $nextGen,
                        'error_code' => null,
                        'updated_at' => now(),
                    ]);
                    DB::table('processing_runs')->insert([
                        'media_id' => (int) $media->id,
                        'stage' => 'process',
                        'generation' => $nextGen,
                        'state' => 'pending',
                        'attempts' => 0,
                        'fencing_token' => 0,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                    $changedEditorial = true;
                    break;

                default:
                    throw new RuntimeException('invalid_action', 422);
            }

            if ($changedEditorial) {
                $nextRevision++;
            }

            $confirmedVariants = (int) DB::table('media_variants')
                ->where('media_id', (int) $media->id)
                ->where('generation', (int) $media->active_generation)
                ->where('confirmed', true)
                ->count();

            $nowEligible = $action !== 'reprocess'
                && $media->processing_status === 'ready'
                && $nextSafety === 'approved'
                && !$nextHidden
                && $confirmedVariants > 0;

            // Allocate published_sequence ONLY on first ever publication
            if ($nowEligible && $nextFirstPub === null) {
                $lastPubSeq++;
                $nextPubSeq = $lastPubSeq;
                $nextFirstPub = now();
            }

            $nowVisible = $nowEligible && $nextFirstPub !== null;

            DB::table('media_editorial')->where('media_id', (int) $media->id)->update([
                'hidden' => $nextHidden,
                'featured' => $nextFeatured,
                'feature_sequence' => $nextFeatureSeq,
                'featured_at' => $nextFeatured ? ($editorial->featured_at ?? now()) : null,
                'hidden_at' => $nextHidden ? ($editorial->hidden_at ?? now()) : null,
                'updated_by' => $actorId,
                'revision' => $nextRevision,
                'updated_at' => now(),
            ]);

            $outboxId = null;
            $emitOp = null;

            if ($action === 'delete' || ($wasVisible && !$nowVisible)) {
                $emitOp = 'remove';
            } elseif ($nowVisible && ($changedEditorial || !$wasVisible)) {
                $emitOp = 'upsert';
            }

            if ($emitOp !== null) {
                $lastChangeSeq++;
                $nextPubVer++;
            }

            DB::table('media')->where('id', (int) $media->id)->update([
                'safety_status' => $nextSafety,
                'first_published_at' => $nextFirstPub,
                'published_sequence' => $nextPubSeq,
                'public_version' => $nextPubVer,
                'updated_at' => now(),
            ]);

            DB::table('event_counters')->where('event_id', $eventId)->update([
                'last_published_seq' => $lastPubSeq,
                'last_change_seq' => $lastChangeSeq,
                'last_feature_seq' => $lastFeatureSeq,
                'updated_at' => now(),
            ]);

            // Sync upload_files state on first publish after approve/restore
            if ($nowVisible && $nextFirstPub !== null) {
                $source = DB::table('media_sources')->where('id', (int) $media->source_id)->first();
                if ($source !== null && $source->kind === 'manual' && $source->upload_file_id !== null) {
                    DB::table('upload_files')
                        ->where('id', (int) $source->upload_file_id)
                        ->whereNotIn('state', ['canceled'])
                        ->update(['state' => 'published', 'updated_at' => now()]);
                }
            }

            $presentationOutboxId = null;
            if (in_array($action, ['hide', 'delete'], true)) {
                $cancelledPres = $this->presentations->cancelActiveForMediaInTx(
                    $eventId,
                    (int) $media->id,
                    $action === 'delete' ? 'media_deleted' : 'media_hidden',
                );
                if (!empty($cancelledPres['outbox_id'])) {
                    $presentationOutboxId = (int) $cancelledPres['outbox_id'];
                }
            } elseif ($nowVisible) {
                $activatedPres = $this->presentations->activateWaitingForMediaInTx($eventId, (int) $media->id);
                if (!empty($activatedPres['outbox_id'])) {
                    $presentationOutboxId = (int) $activatedPres['outbox_id'];
                }
            }

            $projection = $emitOp === 'upsert' ? $this->projections->buildForMediaId((int) $media->id) : null;

            if ($emitOp !== null) {
                DB::table('media_change_log')->insert([
                    'event_id' => $eventId,
                    'change_sequence' => $lastChangeSeq,
                    'media_id' => (int) $media->id,
                    'public_id' => $mediaPublicId,
                    'public_version' => $nextPubVer,
                    'operation' => $emitOp,
                    'projection_json' => $projection !== null ? json_encode($projection, JSON_UNESCAPED_UNICODE) : null,
                    'created_at' => now(),
                ]);

                $outboxId = DB::table('outbox')->insertGetId([
                    'event_id' => $eventId,
                    'kind' => 'media.changed',
                    'dedupe_key' => "media.changed:{$eventId}:{$lastChangeSeq}",
                    'payload' => json_encode([
                        'change_sequence' => $lastChangeSeq,
                        'operation' => $emitOp,
                        'public_id' => $mediaPublicId,
                        'public_version' => $nextPubVer,
                        'deleted' => $action === 'delete',
                        'media' => $projection,
                    ], JSON_UNESCAPED_UNICODE),
                    'state' => 'pending',
                    'available_at' => now(),
                    'created_at' => now(),
                ]);
            }

            $after = [
                'hidden' => $nextHidden,
                'featured' => $nextFeatured,
                'feature_sequence' => $nextFeatureSeq,
                'safety_status' => $nextSafety,
                'revision' => $nextRevision,
                'public_version' => $nextPubVer,
                'published_sequence' => $nextPubSeq,
            ];

            DB::table('editorial_audit')->insert([
                'event_id' => $eventId,
                'media_id' => (int) $media->id,
                'actor_id' => $actorId,
                'operation_id' => $operationId,
                'action' => $action,
                'before_json' => json_encode($before, JSON_UNESCAPED_UNICODE),
                'after_json' => json_encode($after, JSON_UNESCAPED_UNICODE),
                'created_at' => now(),
            ]);

            $payload = [
                'media_id' => $mediaPublicId,
                'deleted' => $action === 'delete',
                'action' => $action,
                'hidden' => $nextHidden,
                'featured' => $nextFeatured,
                'feature_sequence' => $nextFeatureSeq,
                'safety_status' => $nextSafety,
                'revision' => $nextRevision,
                'public_version' => $nextPubVer,
                'published_sequence' => $nextPubSeq,
                'change_sequence' => $emitOp !== null ? $lastChangeSeq : null,
            ];

            DB::table('operation_receipts')->insert([
                'actor_id' => $actorId,
                'operation_id' => $operationId,
                'request_hash' => $requestHash,
                'result_revision' => $nextRevision,
                'result_json' => json_encode($payload, JSON_UNESCAPED_UNICODE),
                'created_at' => now(),
            ]);

            return [
                'replayed' => false,
                'outbox_id' => $outboxId,
                'presentation_outbox_id' => $presentationOutboxId,
                'purge_media_id' => $action === 'delete' ? (int) $media->id : null,
                'reprocess_media_id' => $reprocessQueue !== null ? (int) $media->id : null,
                'reprocess_gen' => $reprocessQueue !== null ? $nextGen : null,
                'reprocess_queue' => $reprocessQueue,
                'payload' => $payload,
            ];
        }, 5);
        } catch (RuntimeException $e) {
            if ($e->getCode() === 409 && str_starts_with($e->getMessage(), 'revision_conflict:')) {
                $currentRev = (int) substr($e->getMessage(), strlen('revision_conflict:'));
                $this->audit->record('editorial', 'conflict_409', 'warning', [
                    'action' => $action,
                    'expected_revision' => $expectedRevision,
                    'current_revision' => $currentRev,
                ], $eventId, $mediaPublicId, actorId: $actorId);
            }
            throw $e;
        }

        if (!$result['replayed']) {
            try {
                $this->eventCache->invalidate($eventId);
                if (in_array($action, ['hide', 'delete'], true)) {
                    $this->eventCache->clearActiveWallCommandForMedia($eventId, $mediaPublicId);
                }
            } catch (Throwable) {
                // Cache invalidation error must not fail an already-committed moderation action
            }
            $p = $result['payload'];
            $this->audit->record('editorial', $action, 'info', [
                'hidden' => $p['hidden'],
                'featured' => $p['featured'],
                'revision' => $p['revision'],
                'public_version' => $p['public_version'],
                'change_sequence' => $p['change_sequence'],
            ], $eventId, $mediaPublicId, actorId: $actorId);
        }

        if (!empty($result['presentation_outbox_id'])) {
            $this->presentations->afterPresentationCommit($eventId, null, (int) $result['presentation_outbox_id']);
        }
        if ($result['outbox_id'] !== null) {
            $this->dispatcher->dispatch(
                new DispatchOutboxJob((int) $result['outbox_id']),
                'realtime',
                'realtime',
                $eventId,
                $mediaPublicId,
            );
        }
        if ($result['reprocess_media_id'] !== null && $result['reprocess_queue'] !== null) {
            $this->dispatcher->dispatch(
                new ProcessMediaJob((int) $result['reprocess_media_id'], (int) $result['reprocess_gen']),
                (string) $result['reprocess_queue'],
                'processing',
                $eventId,
                $mediaPublicId,
            );
        }
        if (!empty($result['purge_media_id'])) {
            $this->dispatcher->dispatch(
                new PurgeDeletedMediaJob((int) $result['purge_media_id']),
                'reconcile',
                'reconcile',
                $eventId,
                $mediaPublicId,
            );
        }

        return $result['payload'];
    }
}

