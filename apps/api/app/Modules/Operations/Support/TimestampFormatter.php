<?php
declare(strict_types=1);

namespace App\Modules\Operations\Support;

use Illuminate\Support\Carbon;
use Throwable;

/**
 * Normalizes PostgreSQL timestamptz / Carbon values to strict RFC3339 / ISO-8601
 * strings (compatible with Safari/WebKit, Chromium, Firefox, and Intl.DateTimeFormat).
 */
final class TimestampFormatter
{
    public const DISPLAY_TIMEZONE = 'America/Sao_Paulo';

    public static function toIso8601(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        try {
            return Carbon::parse((string) $value)->utc()->toIso8601String();
        } catch (Throwable) {
            return (string) $value;
        }
    }

    public static function toSaoPauloIso8601(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        try {
            return Carbon::parse((string) $value)->setTimezone(self::DISPLAY_TIMEZONE)->toIso8601String();
        } catch (Throwable) {
            return (string) $value;
        }
    }
}
