<?php
declare(strict_types=1);

namespace App\Modules\Presentations\Support;

/**
 * Pure, deterministic parser and validator for interactive wall presentations.
 *
 * Rules:
 * - "5-Texto" => 5s, "Texto"
 * - "10-Texto" => 10s, "Texto"
 * - Without prefix => defaultDuration (30s)
 * - Accepted duration range: 1..120 seconds
 * - Removes ONLY the leading duration prefix (when parsePrefix=true)
 * - Preserves Unicode, PT-BR accents, internal spaces, emojis, and line breaks
 * - Validates strict UTF-8 and max character length without invalid byte truncation
 * - Rejects empty messages, invalid durations, invalid UTF-8, and oversized payloads
 */
final class PresentationTextParser
{
    public const MIN_DURATION_SECONDS = 1;
    public const MAX_DURATION_SECONDS = 120;
    public const DEFAULT_DURATION_SECONDS = 30;
    public const MAX_TEXT_NOTICE_CHARS = 500;
    public const MAX_IMAGE_CAPTION_CHARS = 280;
    public const MAX_LINES = 12;

    /**
     * @return array{ok:true,text:string,duration_seconds:int,prefix_used:bool,char_count:int,line_count:int}|array{ok:false,error:string}
     */
    public static function parse(
        string $raw,
        string $kind = 'text_notice',
        ?int $explicitDuration = null,
        bool $parsePrefix = true,
        int $defaultDuration = self::DEFAULT_DURATION_SECONDS,
    ): array {
        if (!in_array($kind, ['text_notice', 'image_caption'], true)) {
            return ['ok' => false, 'error' => 'invalid_kind'];
        }

        if (!mb_check_encoding($raw, 'UTF-8')) {
            return ['ok' => false, 'error' => 'invalid_utf8'];
        }

        // Strip UTF-8 BOM if present, normalize CRLF/CR to LF, remove ASCII control chars except \n and \t
        $clean = preg_replace('/^\x{FEFF}/u', '', $raw) ?? $raw;
        $clean = str_replace(["\r\n", "\r"], "\n", $clean);
        $clean = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/u', '', $clean);
        if (!is_string($clean)) {
            return ['ok' => false, 'error' => 'invalid_utf8'];
        }

        if (trim($clean) === '') {
            return ['ok' => false, 'error' => 'empty_text'];
        }

        $duration = max(self::MIN_DURATION_SECONDS, min(self::MAX_DURATION_SECONDS, $defaultDuration));
        $prefixUsed = false;
        $body = $clean;

        if ($explicitDuration !== null) {
            if ($explicitDuration < self::MIN_DURATION_SECONDS || $explicitDuration > self::MAX_DURATION_SECONDS) {
                return ['ok' => false, 'error' => 'invalid_duration'];
            }
            $duration = $explicitDuration;
        }

        if ($parsePrefix) {
            $trimmedLead = ltrim($clean, " \t");
            if (preg_match('/^([+-]?\d+)-([\s\S]*)$/u', $trimmedLead, $matches) === 1) {
                $rawNum = $matches[1];
                if (str_starts_with($rawNum, '-') || str_starts_with($rawNum, '+') || strlen($rawNum) > 6) {
                    return ['ok' => false, 'error' => 'invalid_duration'];
                }
                $parsedSec = (int) $rawNum;
                if ($parsedSec < self::MIN_DURATION_SECONDS || $parsedSec > self::MAX_DURATION_SECONDS) {
                    return ['ok' => false, 'error' => 'invalid_duration'];
                }
                if ($explicitDuration === null) {
                    $duration = $parsedSec;
                }
                $prefixUsed = true;
                $body = $matches[2];
            }
        }

        // Trim only outer whitespace while preserving internal spaces, indentation between words, emojis, and line breaks
        $body = trim($body);
        if ($body === '') {
            return ['ok' => false, 'error' => 'empty_text'];
        }

        // Normalize runs of >3 consecutive newlines down to 2? Preserve exact line breaks, just enforce max line count
        $lineCount = substr_count($body, "\n") + 1;
        if ($lineCount > self::MAX_LINES) {
            return ['ok' => false, 'error' => 'too_many_lines'];
        }

        $charCount = mb_strlen($body, 'UTF-8');
        $maxChars = $kind === 'image_caption' ? self::MAX_IMAGE_CAPTION_CHARS : self::MAX_TEXT_NOTICE_CHARS;
        if ($charCount > $maxChars) {
            return ['ok' => false, 'error' => 'text_too_long'];
        }

        return [
            'ok' => true,
            'text' => $body,
            'duration_seconds' => $duration,
            'prefix_used' => $prefixUsed,
            'char_count' => $charCount,
            'line_count' => $lineCount,
        ];
    }
}
