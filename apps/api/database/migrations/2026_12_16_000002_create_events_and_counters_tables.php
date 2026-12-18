<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('events', function (Blueprint $table): void {
            $table->id();
            $table->string('slug', 80)->unique();
            $table->string('name', 160);
            $table->string('state', 24)->default('active');
            $table->string('access_mode', 24)->default('private');
            $table->boolean('manual_auto_publish')->default(false);
            $table->boolean('whatsapp_auto_publish')->default(false);
            $table->unsignedBigInteger('branding_revision')->default(1);
            $table->jsonb('theme_json')->default('{}');
            $table->unsignedBigInteger('quota_bytes')->default(21474836480);
            $table->unsignedBigInteger('used_bytes')->default(0);
            $table->timestampsTz();
        });

        DB::statement("ALTER TABLE events ADD CONSTRAINT events_state_check CHECK (state IN ('draft', 'active', 'ended'))");
        DB::statement("ALTER TABLE events ADD CONSTRAINT events_access_mode_check CHECK (access_mode IN ('private', 'public_link'))");
        DB::statement('ALTER TABLE events ADD CONSTRAINT events_quota_check CHECK (quota_bytes >= 0 AND used_bytes >= 0)');

        Schema::create('event_counters', function (Blueprint $table): void {
            $table->unsignedBigInteger('event_id')->primary();
            $table->unsignedBigInteger('last_published_seq')->default(0);
            $table->unsignedBigInteger('last_change_seq')->default(0);
            $table->unsignedBigInteger('last_feature_seq')->default(0);
            $table->timestampTz('updated_at')->useCurrent();

            $table->foreign('event_id')->references('id')->on('events')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('event_counters');
        Schema::dropIfExists('events');
    }
};
