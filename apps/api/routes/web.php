<?php

use App\Modules\Gallery\Http\Controllers\MediaDeliveryController;
use Illuminate\Support\Facades\Route;

// Public versioned media variants only (originals are NEVER routed here)
Route::get('/media/{publicId}/{variantKey}/{generation}', [MediaDeliveryController::class, 'show'])
    ->where([
        'publicId' => '[a-zA-Z0-9_-]{8,40}',
        'variantKey' => '[a-z0-9_]{3,32}',
        'generation' => '[0-9]{1,6}',
    ]);
