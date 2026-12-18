<?php

use Illuminate\Support\Facades\Broadcast;

Broadcast::channel('event.{slug}', static function ($user = null): bool {
    return true;
});
