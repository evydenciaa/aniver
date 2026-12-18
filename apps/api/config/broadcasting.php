<?php

return [
    'default' => env('BROADCAST_CONNECTION', 'reverb'),
    'connections' => [
        'reverb' => [
            'driver' => 'reverb',
            'key' => env('REVERB_APP_KEY', 'aniver-local-key'),
            'secret' => env('REVERB_APP_SECRET', 'aniver-local-secret'),
            'app_id' => env('REVERB_APP_ID', 'aniver-app'),
            'options' => [
                'host' => env('REVERB_SERVER_CONNECT_HOST', env('REVERB_HOST', '127.0.0.1')),
                'port' => (int) env('REVERB_SERVER_CONNECT_PORT', env('REVERB_PORT', 8081)),
                'scheme' => env('REVERB_SERVER_CONNECT_SCHEME', env('REVERB_SCHEME', 'http')),
                'useTLS' => env('REVERB_SERVER_CONNECT_SCHEME', env('REVERB_SCHEME', 'http')) === 'https',
            ],
            'client_options' => [
                'timeout' => 2.5,
                'connect_timeout' => 1.5,
            ],
        ],
        'log' => ['driver' => 'log'],
        'null' => ['driver' => 'null'],
    ],
];
