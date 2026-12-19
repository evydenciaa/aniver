<?php

return [
    'mode' => env('ANIVER_MODE', 'production'),
    'environment' => env('ANIVER_ENVIRONMENT', env('APP_ENV', 'local')),
    'event_slug' => env('ANIVER_EVENT_SLUG', 'aniver-2026'),
    'event_name' => env('EVENT_NAME', 'Aniver Live'),
    'event_config_path' => env('ANIVER_EVENT_CONFIG_PATH', base_path('../../config/local/event.json')),
    'gallery_access_mode' => env('GALLERY_ACCESS_MODE', 'private'),
    'manual_auto_publish' => filter_var(env('ANIVER_MANUAL_AUTO_PUBLISH', true), FILTER_VALIDATE_BOOL),
    'whatsapp_auto_publish' => filter_var(env('ANIVER_WHATSAPP_AUTO_PUBLISH', true), FILTER_VALIDATE_BOOL),

    'limits' => [
        'max_batch_files' => (int) env('ANIVER_MAX_BATCH_FILES', 500),
        'max_image_bytes' => (int) env('ANIVER_MAX_IMAGE_BYTES', 80 * 1024 * 1024),
        'max_video_bytes' => (int) env('ANIVER_MAX_VIDEO_BYTES', 2 * 1024 * 1024 * 1024),
        'max_image_pixels' => (int) env('ANIVER_MAX_IMAGE_PIXELS', 100_000_000),
        'max_video_duration_ms' => (int) env('ANIVER_MAX_VIDEO_DURATION_MS', 600_000),
        'event_quota_bytes' => (int) env('ANIVER_EVENT_QUOTA_BYTES', 20 * 1024 * 1024 * 1024),
        'upload_file_ttl_seconds' => (int) env('ANIVER_UPLOAD_TTL_SECONDS', 86_400),
        'change_log_retention' => (int) env('ANIVER_CHANGE_LOG_RETENTION', 50_000),
    ],

    'media' => [
        'storage_root' => env('MEDIA_STORAGE_ROOT', storage_path('app/aniver-media')),
        'vips_bin' => env('VIPS_BIN', 'vips'),
        'vipsthumbnail_bin' => env('VIPSTHUMBNAIL_BIN', 'vipsthumbnail'),
        'vips_header_bin' => env('VIPSHEADER_BIN', 'vipsheader'),
        'vips_concurrency' => max(1, (int) env('VIPS_CONCURRENCY', 1)),
        'ffmpeg_bin' => env('FFMPEG_BIN', 'ffmpeg'),
        'ffprobe_bin' => env('FFPROBE_BIN', 'ffprobe'),
        'ffmpeg_threads' => max(1, min(2, (int) env('FFMPEG_THREADS', 1))),
        'process_timeout_image' => (int) env('ANIVER_IMAGE_TIMEOUT', 60),
        'process_timeout_video' => (int) env('ANIVER_VIDEO_TIMEOUT', 300),
        'use_x_accel' => filter_var(env('ANIVER_USE_X_ACCEL', false), FILTER_VALIDATE_BOOL),
        'x_accel_prefix' => env('ANIVER_X_ACCEL_PREFIX', '/_internal_variants'),
        'srgb_icc_path' => env('ANIVER_SRGB_ICC_PATH', '/usr/share/color/icc/colord/sRGB.icc'),
        'unknown_color_policy' => env('ANIVER_UNKNOWN_COLOR_POLICY', 'quarantine'),
    ],

    'tus' => [
        'hook_secret' => env('TUS_HOOK_SECRET', ''),
        'storage_dir' => env('TUS_STORAGE_DIR', storage_path('app/aniver-media/spool/tus')),
        'public_endpoint' => env('TUS_PUBLIC_ENDPOINT', '/api/admin/uploads/tus'),
    ],

    'wall' => [
        'photo_seconds' => (int) env('WALL_PHOTO_SECONDS', 6),
        'video_muted' => filter_var(env('WALL_VIDEO_MUTED', true), FILTER_VALIDATE_BOOL),
        'feature_interval' => (int) env('WALL_FEATURE_INTERVAL', 10),
        'heartbeat_degraded_seconds' => 45,
        'heartbeat_offline_seconds' => 90,
        'pairing_secret' => env('ANIVER_WALL_PAIRING_SECRET', ''),
    ],

    'wall_presentations' => [
        // Fail-closed: WhatsApp presentation ingestion is disabled by default until explicitly enabled by admin/env.
        'whatsapp_enabled' => filter_var(env('ANIVER_WALL_PRESENTATIONS_WHATSAPP_ENABLED', false), FILTER_VALIDATE_BOOL),
        'authorized_phone' => (string) env('ANIVER_WALL_PRESENTATIONS_AUTHORIZED_PHONE', ''),
        'authorized_lids' => array_values(array_filter(array_map('trim', explode(',', (string) env('ANIVER_WALL_PRESENTATIONS_AUTHORIZED_LIDS', ''))))),
        'default_duration_seconds' => max(1, min(120, (int) env('ANIVER_WALL_PRESENTATIONS_DEFAULT_SECONDS', 30))),
        'min_duration_seconds' => 1,
        'max_duration_seconds' => 120,
        'default_ttl_minutes' => max(5, min(1440, (int) env('ANIVER_WALL_PRESENTATIONS_TTL_MINUTES', 30))),
        'show_timer_on_wall' => filter_var(env('ANIVER_WALL_PRESENTATIONS_SHOW_TIMER', false), FILTER_VALIDATE_BOOL),
        'show_progress_on_wall' => filter_var(env('ANIVER_WALL_PRESENTATIONS_SHOW_PROGRESS', false), FILTER_VALIDATE_BOOL),
        'max_text_chars' => 500,
        'max_caption_chars' => 280,
    ],

    'evogo' => [
        'enabled' => filter_var(env('EVOGO_ENABLED', false), FILTER_VALIDATE_BOOL),
        'dry_run' => filter_var(env('EVOGO_DRY_RUN', true), FILTER_VALIDATE_BOOL),
        'base_url' => rtrim((string) env('EVOGO_BASE_URL', ''), '/'),
        'instance_id' => (string) env('EVOGO_INSTANCE_ID', ''),
        'instance_token' => (string) env('EVOGO_INSTANCE_TOKEN', ''),
        'allowed_group_jid' => (string) env('EVOGO_ALLOWED_GROUP_JID', ''),
        'webhook_secret' => (string) env('EVOGO_WEBHOOK_SECRET', ''),
        'allow_from_me' => filter_var(env('EVOGO_ALLOW_FROM_ME', false), FILTER_VALIDATE_BOOL),
        'reaction_enabled' => filter_var(env('EVOGO_REACTION_ENABLED', true), FILTER_VALIDATE_BOOL),
        'reaction_emoji' => (string) env('EVOGO_REACTION_EMOJI', '📸'),
        'processing_reaction_enabled' => filter_var(env('EVOGO_PROCESSING_REACTION_ENABLED', true), FILTER_VALIDATE_BOOL),
        'processing_reaction_emoji' => (string) env('EVOGO_PROCESSING_REACTION_EMOJI', '🕒'),
        'auto_reply_text_enabled' => filter_var(env('EVOGO_AUTO_REPLY_TEXT_ENABLED', false), FILTER_VALIDATE_BOOL),
        'auto_reply_text_template' => (string) env('EVOGO_AUTO_REPLY_TEXT_TEMPLATE', '📸 Publicado ao vivo na galeria e no telão! ✨🎉'),
        'outbound_rate_per_second' => max(1, (int) env('EVOGO_OUTBOUND_RATE_PER_SECOND', 2)),
        'outbound_timeout' => max(5, (int) env('EVOGO_OUTBOUND_TIMEOUT', 15)),
        'quick_templates' => [
            '📸 Foto linda! Já entrou na galeria e no telão ao vivo ✨🎉',
            '🎬 Vídeo publicado no telão! Obrigado por compartilhar 🥳🙌',
            '⭐ Momento especial! Destacamos essa lembrança na festa 💛✨',
            '💛 Obrigado pelo carinho! Mensagem recebida pela organização 🎉',
        ],
        'media_url_allowed_hosts' => array_values(array_filter(array_map('trim', explode(',', (string) env('EVOGO_MEDIA_URL_ALLOWED_HOSTS', ''))))),
        'download_timeout' => (int) env('EVOGO_DOWNLOAD_TIMEOUT', 30),
        'max_inline_base64_bytes' => (int) env('EVOGO_MAX_INLINE_BASE64_BYTES', 64 * 1024 * 1024),
    ],
];

