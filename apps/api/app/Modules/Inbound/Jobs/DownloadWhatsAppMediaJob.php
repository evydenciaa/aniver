<?php
declare(strict_types=1);

namespace App\Modules\Inbound\Jobs;

use App\Modules\Media\Services\StorageService;
use App\Modules\Operations\Services\AuditLogService;
use App\Modules\Operations\Services\SafeQueueDispatcher;
use App\Modules\Processing\Jobs\ProcessMediaJob;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

class DownloadWhatsAppMediaJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 4;
    public int $timeout = 120;

    public function __construct(
        public readonly int $inboxId,
        public readonly int $mediaId,
    ) {}

    public function handle(
        StorageService $storage,
        AuditLogService $audit,
        ?SafeQueueDispatcher $dispatcher = null,
    ): void {
        $dispatcher ??= app(SafeQueueDispatcher::class);
        $startedAt = microtime(true);
        $inbox = DB::table('inbox_messages')->where('id', $this->inboxId)->first();
        $media = DB::table('media')->where('id', $this->mediaId)->first();

        if ($inbox === null || $media === null || $media->processing_status === 'ready') {
            return;
        }

        $queueWaitMs = $inbox->created_at
            ? max(0, (int) round(Carbon::parse((string) $inbox->created_at)->diffInMilliseconds(now())))
            : null;

        if (empty($inbox->media_ref_encrypted)) {
            return;
        }

        DB::table('media')->where('id', $this->mediaId)->update([
            'processing_status' => 'downloading',
            'updated_at' => now(),
        ]);

        $descriptor = json_decode(Crypt::decryptString((string) $inbox->media_ref_encrypted), true);
        if (!is_array($descriptor)) {
            throw new RuntimeException('invalid_media_descriptor');
        }

        $tmpRel = 'spool/whatsapp/dl_'.strtolower((string) Str::ulid()).'.bin';
        $tmpAbs = $storage->absolutePath($tmpRel);
        $storage->ensureDirFor($tmpAbs);

        try {
            $downloaded = false;
            $usedTransport = 'none';
            $ref = $descriptor['ref'] ?? [];

            if (($ref['kind'] ?? '') === 'storage_url' && is_string($ref['value'] ?? null)) {
                $downloaded = $this->downloadAllowlistedUrl($ref['value'], $tmpAbs);
                if ($downloaded) {
                    $usedTransport = 'storage_url';
                }
            }

            if (!$downloaded && is_array($descriptor['fallback'] ?? null)) {
                $downloaded = $this->downloadViaProviderFallback($descriptor['fallback'], $tmpAbs);
                if ($downloaded) {
                    $usedTransport = 'provider_download';
                }
            }

            if (!$downloaded || !is_file($tmpAbs) || filesize($tmpAbs) <= 0) {
                throw new RuntimeException('whatsapp_media_download_failed');
            }

            $sniff = $storage->sniffAndValidate($tmpAbs);
            $maxBytes = $sniff['kind'] === 'video'
                ? (int) config('aniver.limits.max_video_bytes')
                : (int) config('aniver.limits.max_image_bytes');
            if ((int) filesize($tmpAbs) > $maxBytes) {
                throw new RuntimeException('file_too_large');
            }

            $origKey = $storage->originalKey((int) $media->event_id, (string) $media->public_id, $sniff['ext']);
            $stored = $storage->atomicMoveIntoStorage($tmpAbs, $origKey);

            $applied = DB::transaction(function () use ($sniff, $stored): bool {
                $locked = DB::table('media')->where('id', $this->mediaId)->lockForUpdate()->first();
                if ($locked === null || $locked->processing_status === 'ready') {
                    return false;
                }
                $previousBytes = (int) ($locked->bytes ?? 0);
                $newBytes = (int) ($stored['bytes'] ?? 0);
                $byteDelta = $previousBytes === 0 ? $newBytes : max(0, $newBytes - $previousBytes);

                DB::table('media')->where('id', $this->mediaId)->update([
                    'media_type' => $sniff['kind'],
                    'mime' => $sniff['mime'],
                    'bytes' => $newBytes,
                    'storage_key' => $stored['storage_key'],
                    'checksum_sha256' => $stored['checksum_sha256'],
                    'processing_status' => 'queued',
                    'updated_at' => now(),
                ]);
                if ($byteDelta > 0) {
                    DB::table('events')->where('id', (int) $locked->event_id)->increment('used_bytes', $byteDelta);
                }
                DB::table('inbox_messages')->where('id', $this->inboxId)->update([
                    'status' => 'queued',
                    'media_ref_encrypted' => null,
                    'updated_at' => now(),
                ]);
                DB::table('processing_runs')->upsert([
                    'media_id' => $this->mediaId,
                    'stage' => 'download',
                    'generation' => 1,
                    'state' => 'succeeded',
                    'lease_until' => null,
                    'finished_at' => now(),
                    'created_at' => now(),
                    'updated_at' => now(),
                ], ['media_id', 'stage', 'generation'], ['state', 'lease_until', 'finished_at', 'updated_at']);

                // Transactional persistence of next stage: guarantees ReconcilerService recovers even if Redis dispatch fails
                DB::table('processing_runs')->insertOrIgnore([
                    'media_id' => $this->mediaId,
                    'stage' => 'process',
                    'generation' => 1,
                    'state' => 'pending',
                    'attempts' => 0,
                    'fencing_token' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                return true;
            });

            if (!$applied) {
                return;
            }

            $audit->record('download', 'succeeded', 'info', [
                'transport' => $usedTransport,
                'media_type' => $sniff['kind'],
                'mime' => $sniff['mime'],
                'bytes' => $stored['bytes'],
                'queue_wait_ms' => $queueWaitMs,
            ], (int) $media->event_id, (string) $media->public_id, $this->inboxId, durationMs: (int) round((microtime(true) - $startedAt) * 1000));

            $queue = $sniff['kind'] === 'video' ? 'video' : 'whatsapp-photo';
            $dispatcher->dispatch(
                new ProcessMediaJob($this->mediaId, 1),
                $queue,
                'processing',
                (int) $media->event_id,
                (string) $media->public_id,
                $this->inboxId,
            );
        } catch (Throwable $e) {
            @unlink($tmpAbs);
            DB::table('media')->where('id', $this->mediaId)->update([
                'processing_status' => 'failed',
                'error_code' => 'download_failed',
                'updated_at' => now(),
            ]);
            $audit->record('download', 'failed', 'error', [
                'error' => mb_substr($e->getMessage(), 0, 240),
            ], (int) $media->event_id, (string) $media->public_id, $this->inboxId, durationMs: (int) round((microtime(true) - $startedAt) * 1000));
            throw $e;
        }
    }

    private function downloadAllowlistedUrl(string $url, string $destPath): bool
    {
        $parts = parse_url($url);
        if (!is_array($parts) || !in_array(strtolower((string) ($parts['scheme'] ?? '')), ['https', 'http'], true)) {
            return false;
        }
        $host = strtolower((string) ($parts['host'] ?? ''));
        $allowedHosts = (array) config('aniver.evogo.media_url_allowed_hosts', []);
        if ($host === '' || ($allowedHosts !== [] && !in_array($host, $allowedHosts, true))) {
            return false;
        }

        $resp = Http::timeout((int) config('aniver.evogo.download_timeout', 30))
            ->withoutRedirecting()
            ->sink($destPath)
            ->get($url);

        return $resp->successful() && is_file($destPath) && filesize($destPath) > 0;
    }

    private function downloadViaProviderFallback(array $fallbackBody, string $destPath): bool
    {
        $baseUrl = (string) config('aniver.evogo.base_url', '');
        $apiKey = (string) config('aniver.evogo.instance_token', '');
        if ($baseUrl === '' || $apiKey === '') {
            return false;
        }

        $resp = Http::timeout((int) config('aniver.evogo.download_timeout', 30))
            ->withHeaders(['apikey' => $apiKey])
            ->post($baseUrl.'/message/downloadmedia', $fallbackBody);

        if (!$resp->successful()) {
            return false;
        }

        $json = $resp->json();
        $b64 = (string) (
            data_get($json, 'data.base64')
            ?? data_get($json, 'data.Base64')
            ?? data_get($json, 'base64')
            ?? data_get($json, 'Base64')
            ?? ''
        );
        if ($b64 === '') {
            return false;
        }
        if (str_contains($b64, ',')) {
            $b64 = substr($b64, strpos($b64, ',') + 1);
        }
        $raw = base64_decode($b64, true);
        if ($raw === false || $raw === '') {
            return false;
        }

        return file_put_contents($destPath, $raw, LOCK_EX) !== false;
    }
}
