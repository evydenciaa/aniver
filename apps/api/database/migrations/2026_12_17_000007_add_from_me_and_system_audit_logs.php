<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('inbox_messages', function (Blueprint $table): void {
            $table->boolean('from_me')->default(false)->after('sender_alt');
        });

        DB::statement('CREATE INDEX reaction_intents_provider_msg_idx ON reaction_intents (provider_message_id) WHERE provider_message_id IS NOT NULL');

        Schema::create('system_audit_logs', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('event_id')->nullable()->constrained('events')->cascadeOnDelete();
            $table->string('correlation_id', 64)->nullable();
            $table->string('category', 32);
            $table->string('action', 64);
            $table->string('level', 16)->default('info');
            $table->string('media_public_id', 40)->nullable();
            $table->unsignedBigInteger('inbox_id')->nullable();
            $table->unsignedBigInteger('actor_id')->nullable();
            $table->unsignedInteger('duration_ms')->nullable();
            $table->jsonb('context_json')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->index(['event_id', 'created_at'], 'system_audit_logs_event_time_idx');
            $table->index(['category', 'level', 'created_at'], 'system_audit_logs_cat_lvl_idx');
            $table->index('correlation_id', 'system_audit_logs_corr_idx');
            $table->index('media_public_id', 'system_audit_logs_media_idx');
        });

        DB::statement("ALTER TABLE system_audit_logs ADD CONSTRAINT system_audit_logs_level_check CHECK (level IN ('info', 'warning', 'error'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('system_audit_logs');
        DB::statement('DROP INDEX IF EXISTS reaction_intents_provider_msg_idx');
        Schema::table('inbox_messages', function (Blueprint $table): void {
            $table->dropColumn('from_me');
        });
    }
};
