<?php
declare(strict_types=1);

namespace App\Modules\Operations\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * Structured forensic audit logger: writes sanitized JSON events to stderr
 * (for Docker log drivers) and persists queryable entries into system_audit_logs.
 * Automatically scrubs secrets, tokens, base64 payloads, and PII.
 * Never throws into caller business logic.
 */
class AuditLogService
{
    private const SECRET_KEY_FRAGMENTS = [
        'token',
        'secret',
        'password',
        'passwd',
        'apikey',
        'api_key',
        'authorization',
        'cookie',
        'base64',
        'media_ref',
        'mediakey',
        'media_key',
    ];

    public function correlationId(): string
    {
        if (app()->bound('aniver.correlation_id')) {
            $cid = (string) app('aniver.correlation_id');
            if ($cid !== '') {
                return mb_substr($cid, 0, 64);
            }
        }

        return 'job-'.strtolower((string) Str::ulid());
    }

    public function record(
        string $category,
        string $action,
        string $level = 'info',
        array $context = [],
        ?int $eventId = null,
        ?string $mediaPublicId = null,
        ?int $inboxId = null,
        ?int $actorId = null,
        ?int $durationMs = null,
        ?string $correlationId = null,
    ): void {
        $safeLevel = in_array($level, ['info', 'warning', 'error'], true) ? $level : 'info';
        $safeCat = mb_substr(trim($category), 0, 32);
        $safeAct = mb_substr(trim($action), 0, 64);
        $cid = $correlationId !== null && $correlationId !== ''
            ? mb_substr($correlationId, 0, 64)
            : $this->correlationId();
        $safeContext = $this->sanitize($context);
        $safeDur = $durationMs !== null ? max(0, min(86_400_000, $durationMs)) : null;

        try {
            $logPayload = array_filter([
                'correlation_id' => $cid,
                'category' => $safeCat,
                'action' => $safeAct,
                'event_id' => $eventId,
                'media_id' => $mediaPublicId,
                'inbox_id' => $inboxId,
                'actor_id' => $actorId,
                'duration_ms' => $safeDur,
                'context' => $safeContext,
            ], static fn ($v) => $v !== null);

            Log::channel(config('logging.default', 'stderr'))->{$safeLevel}("aniver.{$safeCat}.{$safeAct}", $logPayload);
        } catch (Throwable) {
            // Never disrupt media pipeline if stderr logger fails
        }

        try {
            DB::table('system_audit_logs')->insert([
                'event_id' => $eventId,
                'correlation_id' => $cid,
                'category' => $safeCat,
                'action' => $safeAct,
                'level' => $safeLevel,
                'media_public_id' => $mediaPublicId !== null ? mb_substr($mediaPublicId, 0, 40) : null,
                'inbox_id' => $inboxId,
                'actor_id' => $actorId,
                'duration_ms' => $safeDur,
                'context_json' => json_encode($safeContext, JSON_UNESCAPED_UNICODE),
                'created_at' => now(),
            ]);
        } catch (Throwable) {
            // Never disrupt media pipeline if audit DB insert fails (e.g., pre-migration)
        }
    }

    public function maskJid(?string $jid): ?string
    {
        if ($jid === null || $jid === '') {
            return null;
        }
        if (str_contains($jid, '@')) {
            [$user, $server] = explode('@', $jid, 2);
            $tail = strlen($user) > 4 ? substr($user, -4) : $user;

            return '***'.$tail.'@'.$server;
        }

        return '***'.substr($jid, -4);
    }

    private function sanitize(mixed $value, int $depth = 0): mixed
    {
        if ($depth >= 4) {
            return '[truncated]';
        }
        if (is_array($value)) {
            $out = [];
            $count = 0;
            foreach ($value as $k => $v) {
                if ($count >= 40) {
                    $out['_more'] = true;
                    break;
                }
                $count++;
                $keyStr = is_string($k) ? $k : (string) $k;
                $low = strtolower($keyStr);
                $isSecret = false;
                foreach (self::SECRET_KEY_FRAGMENTS as $frag) {
                    if (str_contains($low, $frag)) {
                        $isSecret = true;
                        break;
                    }
                }
                if ($isSecret) {
                    $out[$keyStr] = '[redacted]';
                    continue;
                }
                if (in_array($low, ['participant', 'sender', 'sender_alt', 'group_jid', 'group_id', 'chat'], true) && is_string($v)) {
                    $out[$keyStr] = $this->maskJid($v);
                    continue;
                }
                $out[$keyStr] = $this->sanitize($v, $depth + 1);
            }

            return $out;
        }
        if (is_string($value)) {
            if (strlen($value) > 400) {
                return mb_substr($value, 0, 400).'…';
            }

            return $value;
        }
        if (is_bool($value) || is_int($value) || is_float($value) || $value === null) {
            return $value;
        }

        return mb_substr((string) $value, 0, 200);
    }
}
