<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Controllers;

use App\Modules\Operations\Models\Event;
use App\Modules\Operations\Support\TimestampFormatter;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Forensic audit logs and pipeline telemetry for admin/operator diagnostics.
 * All persisted context entries are already sanitized by AuditLogService.
 */
class AuditLogController
{
    public function index(Request $request): JsonResponse
    {
        $event = Event::current();
        if ($event === null) {
            return response()->json(['error' => 'event_unavailable'], 503);
        }

        $category = trim((string) $request->query('category', ''));
        if ($category === 'all') {
            $category = '';
        }
        $level = trim((string) $request->query('level', ''));
        if (!in_array($level, ['info', 'warning', 'error'], true)) {
            $level = '';
        }
        $q = trim((string) $request->query('q', ''));
        if (strlen($q) > 64) {
            $q = mb_substr($q, 0, 64);
        }
        $limit = max(1, min(100, (int) $request->query('limit', 50)));

        $query = DB::table('system_audit_logs')
            ->leftJoin('users as actors', 'actors.id', '=', 'system_audit_logs.actor_id')
            ->where(function ($sub) use ($event): void {
                $sub->where('system_audit_logs.event_id', $event->id)->orWhereNull('system_audit_logs.event_id');
            });

        if ($category !== '') {
            $query->where('system_audit_logs.category', mb_substr($category, 0, 32));
        }
        if ($level !== '') {
            $query->where('system_audit_logs.level', $level);
        }
        if ($q !== '') {
            $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $q);
            $pattern = '%'.$escaped.'%';
            $query->where(function ($sub) use ($pattern): void {
                $sub->where('system_audit_logs.correlation_id', 'ilike', $pattern)
                    ->orWhere('system_audit_logs.media_public_id', 'ilike', $pattern)
                    ->orWhere('system_audit_logs.action', 'ilike', $pattern)
                    ->orWhere('system_audit_logs.category', 'ilike', $pattern)
                    ->orWhere('actors.username', 'ilike', $pattern)
                    ->orWhere('actors.name', 'ilike', $pattern);
            });
        }

        $rows = $query
            ->orderByDesc('system_audit_logs.id')
            ->limit($limit)
            ->select([
                'system_audit_logs.*',
                'actors.username as actor_username',
                'actors.name as actor_name',
            ])
            ->get();

        $logs = [];
        foreach ($rows as $r) {
            $ctx = [];
            if ($r->context_json !== null && $r->context_json !== '') {
                $decoded = json_decode((string) $r->context_json, true);
                if (is_array($decoded)) {
                    $ctx = $decoded;
                }
            }
            $logs[] = [
                'id' => (int) $r->id,
                'correlation_id' => $r->correlation_id,
                'category' => (string) $r->category,
                'action' => (string) $r->action,
                'level' => (string) $r->level,
                'media_public_id' => $r->media_public_id,
                'inbox_id' => $r->inbox_id !== null ? (int) $r->inbox_id : null,
                'actor_id' => $r->actor_id !== null ? (int) $r->actor_id : null,
                'actor_username' => $r->actor_username,
                'actor_name' => $r->actor_name,
                'duration_ms' => $r->duration_ms !== null ? (int) $r->duration_ms : null,
                'context' => $ctx,
                'created_at' => TimestampFormatter::toIso8601($r->created_at),
            ];
        }

        $since = now()->subDay();

        $levelCounts = DB::table('system_audit_logs')
            ->where(function ($sub) use ($event): void {
                $sub->where('event_id', $event->id)->orWhereNull('event_id');
            })
            ->where('created_at', '>=', $since)
            ->selectRaw('level, COUNT(*)::int AS total')
            ->groupBy('level')
            ->pluck('total', 'level')
            ->all();

        $byLevel = [
            'info' => (int) ($levelCounts['info'] ?? 0),
            'warning' => (int) ($levelCounts['warning'] ?? 0),
            'error' => (int) ($levelCounts['error'] ?? 0),
        ];

        $byCategory = DB::table('system_audit_logs')
            ->where(function ($sub) use ($event): void {
                $sub->where('event_id', $event->id)->orWhereNull('event_id');
            })
            ->where('created_at', '>=', $since)
            ->selectRaw('category, COUNT(*)::int AS total')
            ->groupBy('category')
            ->pluck('total', 'category')
            ->all();

        $ignoredRows = DB::table('system_audit_logs')
            ->where('event_id', $event->id)
            ->where('created_at', '>=', $since)
            ->where('category', 'webhook')
            ->where('action', 'ignored')
            ->selectRaw("COALESCE(context_json->>'reason', 'unknown') AS reason, COUNT(*)::int AS total")
            ->groupByRaw("COALESCE(context_json->>'reason', 'unknown')")
            ->orderByDesc('total')
            ->limit(12)
            ->get();

        $ignoredByReason = [];
        foreach ($ignoredRows as $ir) {
            $ignoredByReason[(string) $ir->reason] = (int) $ir->total;
        }

        $latency = [
            'photo_processing' => $this->latencyStats($event->id, $since, 'processing', 'succeeded', 'image'),
            'video_processing' => $this->latencyStats($event->id, $since, 'processing', 'succeeded', 'video'),
            'publication_e2e' => $this->latencyStats($event->id, $since, 'publication', 'published', null),
            'whatsapp_outbound' => $this->latencyStats($event->id, $since, 'whatsapp_outbound', 'sent', null),
        ];

        $queueWait = [
            'processing' => $this->contextMetricStats($event->id, $since, 'processing', 'succeeded', 'queue_wait_ms'),
            'whatsapp_outbound' => $this->contextMetricStats($event->id, $since, 'whatsapp_outbound', 'sent', 'queue_wait_ms'),
            'realtime' => $this->contextMetricStats($event->id, $since, 'realtime', 'dispatched', 'queue_wait_ms'),
        ];

        return response()->json([
            'logs' => $logs,
            'summary' => [
                'window_hours' => 24,
                'by_level' => $byLevel,
                'by_category' => array_map('intval', $byCategory),
                'ignored_by_reason' => $ignoredByReason,
                'latency_ms' => $latency,
                'queue_wait_ms' => $queueWait,
                'allow_from_me' => (bool) config('aniver.evogo.allow_from_me', false),
                'max_inline_base64_bytes' => (int) config('aniver.evogo.max_inline_base64_bytes', 64 * 1024 * 1024),
            ],
        ]);
    }

    private function latencyStats(
        int $eventId,
        mixed $since,
        string $category,
        string $action,
        ?string $mediaType,
    ): array {
        $q = DB::table('system_audit_logs')
            ->where('event_id', $eventId)
            ->where('created_at', '>=', $since)
            ->where('category', $category)
            ->where('action', $action)
            ->whereNotNull('duration_ms');

        if ($mediaType !== null) {
            $q->whereRaw("context_json->>'media_type' = ?", [$mediaType]);
        }

        $row = $q->selectRaw(
            'COUNT(*)::int AS samples, '
            .'ROUND(AVG(duration_ms)::numeric)::int AS avg_ms, '
            .'ROUND((percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms))::numeric)::int AS p95_ms, '
            .'MAX(duration_ms)::int AS max_ms'
        )->first();

        return [
            'samples' => (int) ($row->samples ?? 0),
            'avg_ms' => isset($row->avg_ms) ? (int) $row->avg_ms : null,
            'p95_ms' => isset($row->p95_ms) ? (int) $row->p95_ms : null,
            'max_ms' => isset($row->max_ms) ? (int) $row->max_ms : null,
        ];
    }

    private function contextMetricStats(
        int $eventId,
        mixed $since,
        string $category,
        string $action,
        string $key,
    ): array {
        $row = DB::table('system_audit_logs')
            ->where('event_id', $eventId)
            ->where('created_at', '>=', $since)
            ->where('category', $category)
            ->where('action', $action)
            ->whereRaw("(context_json->>?) ~ '^[0-9]+$'", [$key])
            ->selectRaw(
                "COUNT(*)::int AS samples, "
                ."ROUND(AVG((context_json->>'{$key}')::bigint)::numeric)::int AS avg_ms, "
                ."ROUND((percentile_cont(0.95) WITHIN GROUP (ORDER BY (context_json->>'{$key}')::bigint))::numeric)::int AS p95_ms, "
                ."MAX((context_json->>'{$key}')::bigint)::int AS max_ms"
            )
            ->first();

        return [
            'samples' => (int) ($row->samples ?? 0),
            'avg_ms' => isset($row->avg_ms) ? (int) $row->avg_ms : null,
            'p95_ms' => isset($row->p95_ms) ? (int) $row->p95_ms : null,
            'max_ms' => isset($row->max_ms) ? (int) $row->max_ms : null,
        ];
    }
}
