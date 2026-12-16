<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('media_change_log', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->unsignedBigInteger('change_sequence');
            $table->foreignId('media_id')->constrained('media')->cascadeOnDelete();
            $table->string('public_id', 40);
            $table->unsignedBigInteger('public_version');
            $table->string('operation', 16);
            $table->jsonb('projection_json')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->unique(['event_id', 'change_sequence'], 'media_change_log_seq_unique');
            $table->index(['event_id', 'public_id', 'change_sequence'], 'media_change_log_pub_idx');
        });

        DB::statement("ALTER TABLE media_change_log ADD CONSTRAINT media_change_log_op_check CHECK (operation IN ('upsert', 'remove'))");

        Schema::create('outbox', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->string('kind', 48);
            $table->string('dedupe_key', 180)->unique();
            $table->jsonb('payload');
            $table->string('state', 24)->default('pending');
            $table->timestampTz('lease_until')->nullable();
            $table->unsignedInteger('attempts')->default(0);
            $table->timestampTz('available_at')->useCurrent();
            $table->timestampTz('sent_at')->nullable();
            $table->text('last_error')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->index(['state', 'available_at', 'id'], 'outbox_poll_idx');
        });

        DB::statement("ALTER TABLE outbox ADD CONSTRAINT outbox_state_check CHECK (state IN ('pending', 'processing', 'sent', 'failed'))");

        Schema::create('editorial_audit', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->foreignId('media_id')->nullable()->constrained('media')->nullOnDelete();
            $table->foreignId('actor_id')->constrained('users');
            $table->string('operation_id', 120);
            $table->string('action', 48);
            $table->jsonb('before_json')->nullable();
            $table->jsonb('after_json')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->unique(['actor_id', 'operation_id'], 'editorial_audit_actor_op_unique');
            $table->index(['media_id', 'created_at'], 'editorial_audit_media_idx');
        });

        Schema::create('operation_receipts', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('actor_id')->constrained('users');
            $table->string('operation_id', 120);
            $table->string('request_hash', 64);
            $table->unsignedBigInteger('result_revision')->default(0);
            $table->jsonb('result_json');
            $table->timestampTz('created_at')->useCurrent();

            $table->unique(['actor_id', 'operation_id'], 'operation_receipts_actor_op_unique');
        });

        Schema::create('wall_settings', function (Blueprint $table): void {
            $table->unsignedBigInteger('event_id')->primary();
            $table->unsignedBigInteger('revision')->default(1);
            $table->string('mode', 24)->default('live');
            $table->boolean('paused')->default(false);
            $table->boolean('feature_enabled')->default(true);
            $table->unsignedSmallInteger('feature_interval')->default(5);
            $table->string('feature_unit', 16)->default('media');
            $table->unsignedSmallInteger('photo_seconds')->default(6);
            $table->string('video_policy', 16)->default('muted');
            $table->foreignId('updated_by')->nullable()->constrained('users');
            $table->timestampTz('updated_at')->useCurrent();

            $table->foreign('event_id')->references('id')->on('events')->cascadeOnDelete();
        });

        DB::statement("ALTER TABLE wall_settings ADD CONSTRAINT wall_settings_mode_check CHECK (mode IN ('waiting', 'live', 'ended'))");
        DB::statement('ALTER TABLE wall_settings ADD CONSTRAINT wall_settings_feature_interval_check CHECK (feature_interval BETWEEN 1 AND 30)');
        DB::statement("ALTER TABLE wall_settings ADD CONSTRAINT wall_settings_feature_unit_check CHECK (feature_unit IN ('media', 'photo'))");
        DB::statement('ALTER TABLE wall_settings ADD CONSTRAINT wall_settings_photo_seconds_check CHECK (photo_seconds BETWEEN 3 AND 30)');
        DB::statement("ALTER TABLE wall_settings ADD CONSTRAINT wall_settings_video_policy_check CHECK (video_policy IN ('auto', 'muted', 'skip'))");

        Schema::create('wall_player_sessions', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->string('wall_id', 64)->default('main');
            $table->string('player_id', 80);
            $table->unsignedBigInteger('session_epoch');
            $table->string('token_hash', 64);
            $table->unsignedBigInteger('heartbeat_seq')->default(0);
            $table->timestampTz('last_seen_at')->useCurrent();
            $table->string('current_media_id', 40)->nullable();
            $table->string('playback_instance_id', 64)->nullable();
            $table->string('status', 24)->default('online');
            $table->jsonb('metrics_json')->nullable();
            $table->timestampsTz();

            $table->unique(['wall_id', 'player_id', 'session_epoch'], 'wall_sessions_epoch_unique');
        });

        Schema::create('wall_playbacks', function (Blueprint $table): void {
            $table->id();
            $table->string('playback_instance_id', 64)->unique();
            $table->foreignId('session_id')->constrained('wall_player_sessions')->cascadeOnDelete();
            $table->foreignId('media_id')->constrained('media')->cascadeOnDelete();
            $table->string('slot_kind', 16);
            $table->timestampTz('first_frame_at')->nullable();
            $table->timestampTz('completed_at')->nullable();
            $table->string('exit_reason', 32)->nullable();
            $table->unsignedBigInteger('completion_seq');
            $table->timestampTz('created_at')->useCurrent();

            $table->unique(['session_id', 'completion_seq'], 'wall_playbacks_seq_unique');
            $table->index(['session_id', 'completed_at'], 'wall_playbacks_completed_idx');
        });

        DB::statement("ALTER TABLE wall_playbacks ADD CONSTRAINT wall_playbacks_slot_check CHECK (slot_kind IN ('normal', 'featured'))");

        Schema::create('wall_scheduler_checkpoints', function (Blueprint $table): void {
            $table->unsignedBigInteger('session_id')->primary();
            $table->unsignedBigInteger('revision')->default(0);
            $table->unsignedSmallInteger('normal_since_feature')->default(0);
            $table->string('last_feature_key', 64)->nullable();
            $table->unsignedBigInteger('last_completed_seq')->default(0);
            $table->jsonb('cycle_cursor')->nullable();
            $table->timestampTz('updated_at')->useCurrent();

            $table->foreign('session_id')->references('id')->on('wall_player_sessions')->cascadeOnDelete();
        });

        Schema::create('wall_commands', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->string('command_id', 120)->unique();
            $table->string('player_id', 80);
            $table->foreignId('expected_session_id')->nullable()->constrained('wall_player_sessions')->nullOnDelete();
            $table->foreignId('actor_id')->constrained('users');
            $table->string('action', 32);
            $table->jsonb('payload_json')->nullable();
            $table->string('status', 24)->default('accepted');
            $table->timestampTz('expires_at');
            $table->timestampTz('acknowledged_at')->nullable();
            $table->jsonb('result_json')->nullable();
            $table->timestampsTz();

            $table->index(['event_id', 'player_id', 'status'], 'wall_commands_pending_idx');
        });

        DB::statement("ALTER TABLE wall_commands ADD CONSTRAINT wall_commands_status_check CHECK (status IN ('accepted', 'acknowledged', 'failed', 'expired'))");

        Schema::create('reaction_intents', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('inbox_id')->constrained('inbox_messages')->cascadeOnDelete();
            $table->string('purpose', 32);
            $table->jsonb('payload_json')->nullable();
            $table->string('state', 24)->default('pending');
            $table->unsignedInteger('attempts')->default(0);
            $table->text('last_error')->nullable();
            $table->timestampTz('sent_at')->nullable();
            $table->timestampsTz();

            $table->unique(['inbox_id', 'purpose'], 'reaction_intents_unique');
        });

        DB::statement("ALTER TABLE reaction_intents ADD CONSTRAINT reaction_intents_state_check CHECK (state IN ('pending', 'dry_run', 'sent', 'unknown', 'failed'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('reaction_intents');
        Schema::dropIfExists('wall_commands');
        Schema::dropIfExists('wall_scheduler_checkpoints');
        Schema::dropIfExists('wall_playbacks');
        Schema::dropIfExists('wall_player_sessions');
        Schema::dropIfExists('wall_settings');
        Schema::dropIfExists('operation_receipts');
        Schema::dropIfExists('editorial_audit');
        Schema::dropIfExists('outbox');
        Schema::dropIfExists('media_change_log');
    }
};
