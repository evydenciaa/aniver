<?php
declare(strict_types=1);

namespace App\Modules\WhatsApp\EvolutionGo;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use InvalidArgumentException;
use Throwable;

/**
 * Authenticated HTTP transport for Evolution Go 0.7.3.
 * Never logs apikey, instanceToken, group JIDs, or participant identifiers.
 * Only dispatches envelopes produced by Contract.php.
 */
class EvolutionGoClient
{
    private const ALLOWED_PATHS = [
        '/message/react',
        '/send/text',
        '/send/media',
    ];

    public function isConfigured(): bool
    {
        return trim((string) config('aniver.evogo.base_url', '')) !== ''
            && trim((string) config('aniver.evogo.instance_id', '')) !== ''
            && trim((string) config('aniver.evogo.instance_token', '')) !== ''
            && trim((string) config('aniver.evogo.allowed_group_jid', '')) !== '';
    }

    public function isLiveOutboundAllowed(): bool
    {
        return (bool) config('aniver.evogo.enabled', false)
            && !(bool) config('aniver.evogo.dry_run', true)
            && $this->isConfigured();
    }

    /**
     * Check live Evolution Go /instance/status (cached 15s unless fresh=true).
     * Never exposes secrets, raw URLs, or JIDs.
     */
    public function checkInstanceStatus(bool $fresh = false): array
    {
        $base = [
            'enabled' => (bool) config('aniver.evogo.enabled', false),
            'dry_run' => (bool) config('aniver.evogo.dry_run', true),
            'configured' => $this->isConfigured(),
            'reachable' => false,
            'connected' => false,
            'state' => 'unconfigured',
            'checked_at' => now()->toIso8601String(),
        ];

        $baseUrl = rtrim((string) config('aniver.evogo.base_url', ''), '/');
        $apiKey = (string) config('aniver.evogo.instance_token', '');
        if ($baseUrl === '' || $apiKey === '') {
            return $base;
        }

        $cacheKey = 'aniver:evogo:instance_status';
        if ($fresh) {
            Cache::forget($cacheKey);
        }

        return Cache::remember($cacheKey, 15, function () use ($base, $baseUrl, $apiKey): array {
            try {
                $resp = Http::timeout(5)
                    ->withoutRedirecting()
                    ->acceptJson()
                    ->withHeaders(['apikey' => $apiKey])
                    ->get($baseUrl.'/instance/status');

                $body = $resp->json();
                $connected = false;
                $state = 'http_'.$resp->status();
                if ($resp->successful() && is_array($body)) {
                    $rawState = (string) (
                        data_get($body, 'data.State')
                        ?? data_get($body, 'data.Status')
                        ?? data_get($body, 'data.state')
                        ?? data_get($body, 'data.status')
                        ?? data_get($body, 'state')
                        ?? data_get($body, 'status')
                        ?? ''
                    );
                    // Evolution Go 0.7.3 returns PascalCase `data.Connected` and `data.LoggedIn`
                    $isLoggedIn = data_get($body, 'data.LoggedIn')
                        ?? data_get($body, 'data.Connected')
                        ?? data_get($body, 'data.loggedIn')
                        ?? data_get($body, 'data.connected')
                        ?? data_get($body, 'connected');
                    $connected = $isLoggedIn === true
                        || in_array(strtolower($rawState), ['open', 'connected', 'online', 'authenticated'], true);
                    $state = $rawState !== '' ? strtolower(mb_substr($rawState, 0, 40)) : ($connected ? 'connected' : 'disconnected');
                }

                return array_merge($base, [
                    'reachable' => $resp->status() > 0 && $resp->status() < 500,
                    'connected' => $connected,
                    'state' => $state,
                    'checked_at' => now()->toIso8601String(),
                ]);
            } catch (Throwable) {
                return array_merge($base, [
                    'reachable' => false,
                    'connected' => false,
                    'state' => 'unreachable',
                    'checked_at' => now()->toIso8601String(),
                ]);
            }
        });
    }

    /**
     * Read-only lookup on Evolution Go POST /group/info for the allowlisted group to resolve
     * verified @lid JIDs paired with the configured authorized phone number.
     * Never sends WhatsApp messages, never mutates instance state, never logs tokens or JIDs.
     *
     * @return array{ok:bool,lids:array<int,string>,error:?string}
     */
    public function resolveAuthorizedLidsForPhone(string $authorizedPhoneDigits): array
    {
        $cleanDigits = Contract::normalizePhoneDigits($authorizedPhoneDigits);
        $baseUrl = rtrim((string) config('aniver.evogo.base_url', ''), '/');
        $apiKey = (string) config('aniver.evogo.instance_token', '');
        $groupJid = trim((string) config('aniver.evogo.allowed_group_jid', ''));

        if ($cleanDigits === '' || $baseUrl === '' || $apiKey === '' || $groupJid === '') {
            return ['ok' => false, 'lids' => [], 'error' => 'not_configured'];
        }

        try {
            $resp = Http::timeout(5)
                ->withoutRedirecting()
                ->acceptJson()
                ->withHeaders(['apikey' => $apiKey])
                ->post($baseUrl.'/group/info', ['groupJid' => $groupJid]);

            if (!$resp->successful()) {
                return ['ok' => false, 'lids' => [], 'error' => 'http_'.$resp->status()];
            }

            $json = $resp->json();
            $participants = data_get($json, 'data.Participants')
                ?? data_get($json, 'data.participants')
                ?? data_get($json, 'Participants')
                ?? [];

            if (!is_array($participants)) {
                return ['ok' => true, 'lids' => [], 'error' => null];
            }

            $lids = [];
            foreach ($participants as $pt) {
                if (!is_array($pt)) {
                    continue;
                }
                $pn = (string) ($pt['PhoneNumber'] ?? $pt['phoneNumber'] ?? '');
                $jid = (string) ($pt['JID'] ?? $pt['jid'] ?? '');
                $lid = (string) ($pt['LID'] ?? $pt['lid'] ?? '');

                $pnCandidate = str_contains($pn, '@s.whatsapp.net') ? $pn : (str_contains($jid, '@s.whatsapp.net') ? $jid : '');
                $lidCandidate = str_contains($lid, '@lid') ? $lid : (str_contains($jid, '@lid') ? $jid : '');

                if ($pnCandidate !== '' && $lidCandidate !== '' && Contract::matchesAuthorizedSender($pnCandidate, '', [$cleanDigits], [])) {
                    $cleanLid = explode(':', explode('@', trim($lidCandidate), 2)[0], 2)[0].'@lid';
                    if (preg_match('/^[0-9]+@lid$/D', $cleanLid)) {
                        $lids[$cleanLid] = true;
                    }
                }
            }

            return ['ok' => true, 'lids' => array_keys($lids), 'error' => null];
        } catch (Throwable) {
            return ['ok' => false, 'lids' => [], 'error' => 'transport_error'];
        }
    }

    /**
     * Dispatch a Contract.php-validated outbound envelope to Evolution Go 0.7.3.
     *
     * @return array{outcome:string,http_status:int,provider_message_id:?string,retry_after:?int,error:?string}
     */
    public function dispatchEnvelope(array $envelope): array
    {
        $path = (string) ($envelope['path'] ?? '');
        $body = $envelope['body'] ?? null;
        if (!in_array($path, self::ALLOWED_PATHS, true) || !is_array($body)) {
            throw new InvalidArgumentException('invalid_evogo_envelope');
        }

        $baseUrl = rtrim((string) config('aniver.evogo.base_url', ''), '/');
        $apiKey = (string) config('aniver.evogo.instance_token', '');
        if ($baseUrl === '' || $apiKey === '') {
            return [
                'outcome' => 'failed',
                'http_status' => 0,
                'provider_message_id' => null,
                'retry_after' => null,
                'error' => 'evogo_not_configured',
            ];
        }

        $startedAt = microtime(true);
        try {
            $resp = Http::timeout((int) config('aniver.evogo.outbound_timeout', 15))
                ->withoutRedirecting()
                ->acceptJson()
                ->withHeaders(['apikey' => $apiKey])
                ->post($baseUrl.$path, $body);
        } catch (ConnectionException) {
            // Network timeout/drop is ambiguous: provider may have processed the send. Never blindly retry!
            return [
                'outcome' => 'unknown',
                'http_status' => 0,
                'provider_message_id' => null,
                'retry_after' => null,
                'duration_ms' => (int) round((microtime(true) - $startedAt) * 1000),
                'error' => 'network_timeout_ambiguous',
            ];
        } catch (Throwable) {
            return [
                'outcome' => 'unknown',
                'http_status' => 0,
                'provider_message_id' => null,
                'retry_after' => null,
                'duration_ms' => (int) round((microtime(true) - $startedAt) * 1000),
                'error' => 'transport_exception_ambiguous',
            ];
        }

        $durationMs = (int) round((microtime(true) - $startedAt) * 1000);
        $status = $resp->status();
        if ($status >= 200 && $status < 300) {
            $json = $resp->json();
            $msgId = data_get($json, 'data.Info.ID')
                ?? data_get($json, 'data.id')
                ?? data_get($json, 'data.messageId')
                ?? data_get($json, 'id')
                ?? data_get($json, 'key.id');

            return [
                'outcome' => 'sent',
                'http_status' => $status,
                'provider_message_id' => is_string($msgId) && $msgId !== '' ? mb_substr($msgId, 0, 180) : null,
                'retry_after' => null,
                'duration_ms' => $durationMs,
                'error' => null,
            ];
        }

        $errJson = $resp->json();
        $errHint = is_array($errJson)
            ? (string) (data_get($errJson, 'error') ?? data_get($errJson, 'message') ?? '')
            : '';
        $errHint = $errHint !== '' ? ':'.mb_substr(preg_replace('/\s+/', ' ', trim($errHint)) ?? '', 0, 140) : '';

        if ($status === 429) {
            $retryAfter = max(2, min(60, (int) $resp->header('Retry-After', '5')));

            return [
                'outcome' => 'retry_after',
                'http_status' => 429,
                'provider_message_id' => null,
                'retry_after' => $retryAfter,
                'duration_ms' => $durationMs,
                'error' => 'rate_limited_429',
            ];
        }

        if ($status >= 500) {
            // 5xx may have side effects on upstream WhatsApp transport: mark unknown, do not spam retries
            return [
                'outcome' => 'unknown',
                'http_status' => $status,
                'provider_message_id' => null,
                'retry_after' => null,
                'duration_ms' => $durationMs,
                'error' => 'provider_http_'.$status.$errHint,
            ];
        }

        return [
            'outcome' => 'failed',
            'http_status' => $status,
            'provider_message_id' => null,
            'retry_after' => null,
            'duration_ms' => $durationMs,
            'error' => 'provider_http_'.$status.$errHint,
        ];
    }
}
