<?php

use Illuminate\Support\Facades\Schedule;

Schedule::command('aniver:reconcile')->everyMinute()->withoutOverlapping();

