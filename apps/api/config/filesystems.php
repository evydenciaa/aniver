<?php

return [
    'default' => 'private',
    'disks' => [
        'private' => [
            'driver' => 'local',
            'root' => env('MEDIA_STORAGE_ROOT', storage_path('app/aniver-media')),
            'throw' => true,
        ],
    ],
];
