<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('reaction_intents', function (Blueprint $table): void {
            $table->foreignId('event_id')->nullable()->after('id')->constrained('events')->cascadeOnDelete();
            $table->string('kind', 24)->default('reaction')->after('purpose');
            $table->string('operation_id', 120)->nullable()->after('kind');
            $table->foreignId('actor_id')->nullable()->after('operation_id')->constrained('users')->nullOnDelete();
            $table->string('emoji', 16)->nullable()->after('actor_id');
            $table->string('preview_text', 320)->nullable()->after('emoji');
            $table->string('provider_message_id', 180)->nullable()->after('last_error');
            $table->timestampTz('lease_until')->nullable()->after('sent_at');
        });

        // Backfill event_id from inbox_messages for any existing rows
        DB::statement('UPDATE reaction_intents ri SET event_id = im.event_id FROM inbox_messages im WHERE ri.inbox_id = im.id AND ri.event_id IS NULL');

        // Relax unique constraint so manual replies/reactions can be sent multiple times with idempotent operation_id,
        // while keeping strict DB-level deduplication for automatic intents.
        DB::statement('ALTER TABLE reaction_intents DROP CONSTRAINT IF EXISTS reaction_intents_unique');
        DB::statement('ALTER TABLE reaction_intents DROP CONSTRAINT IF EXISTS reaction_intents_state_check');

        DB::statement("ALTER TABLE reaction_intents ADD CONSTRAINT reaction_intents_kind_check CHECK (kind IN ('reaction', 'reply_text', 'reply_media'))");
        DB::statement("ALTER TABLE reaction_intents ADD CONSTRAINT reaction_intents_state_check CHECK (state IN ('pending', 'sending', 'dry_run', 'sent', 'unknown', 'failed', 'cancelled'))");

        DB::statement("CREATE UNIQUE INDEX reaction_intents_auto_unique ON reaction_intents (inbox_id, purpose) WHERE purpose IN ('published_reaction', 'processing_reaction', 'published_reply_text')");
        DB::statement('CREATE UNIQUE INDEX reaction_intents_manual_op_unique ON reaction_intents (actor_id, operation_id) WHERE operation_id IS NOT NULL');
        DB::statement('CREATE INDEX reaction_intents_event_state_idx ON reaction_intents (event_id, state, id DESC)');
        DB::statement("CREATE INDEX reaction_intents_pending_idx ON reaction_intents (state, lease_until, id) WHERE state IN ('pending', 'sending')");
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS reaction_intents_pending_idx');
        DB::statement('DROP INDEX IF EXISTS reaction_intents_event_state_idx');
        DB::statement('DROP INDEX IF EXISTS reaction_intents_manual_op_unique');
        DB::statement('DROP INDEX IF EXISTS reaction_intents_auto_unique');
        DB::statement('ALTER TABLE reaction_intents DROP CONSTRAINT IF EXISTS reaction_intents_kind_check');
        DB::statement('ALTER TABLE reaction_intents DROP CONSTRAINT IF EXISTS reaction_intents_state_check');
        DB::statement("ALTER TABLE reaction_intents ADD CONSTRAINT reaction_intents_state_check CHECK (state IN ('pending', 'dry_run', 'sent', 'unknown', 'failed'))");

        Schema::table('reaction_intents', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('actor_id');
            $table->dropConstrainedForeignId('event_id');
            $table->dropColumn(['kind', 'operation_id', 'emoji', 'preview_text', 'provider_message_id', 'lease_until']);
            $table->unique(['inbox_id', 'purpose'], 'reaction_intents_unique');
        });
    }
};
