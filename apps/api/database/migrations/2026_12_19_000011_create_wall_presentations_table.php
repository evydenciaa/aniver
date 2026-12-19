<?php
declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('event_counters', 'last_presentation_rev')) {
            Schema::table('event_counters', function (Blueprint $table): void {
                $table->unsignedBigInteger('last_presentation_rev')->default(0);
            });
        }

        if (!Schema::hasTable('wall_presentations')) {
            Schema::create('wall_presentations', function (Blueprint $table): void {
                $table->id();
                $table->string('public_id', 40)->unique();
                $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
                $table->string('kind', 24);
                $table->string('source', 24);
                $table->string('visual_style', 24)->default('royal_gold');
                $table->string('display_mode', 24)->default('next_transition');
                $table->smallInteger('priority')->default(0);
                $table->foreignId('inbox_message_id')->nullable()->constrained('inbox_messages')->nullOnDelete();
                $table->string('source_message_id', 180)->nullable();
                $table->foreignId('media_id')->nullable()->constrained('media')->nullOnDelete();
                $table->string('media_public_id', 40)->nullable();
                $table->text('normalized_text');
                $table->unsignedSmallInteger('duration_seconds')->default(30);
                $table->string('state', 24)->default('queued');
                $table->unsignedBigInteger('revision')->default(1);
                $table->foreignId('actor_id')->nullable()->constrained('users')->nullOnDelete();
                $table->string('operation_id', 120)->nullable();
                $table->timestampTz('expires_at');
                $table->timestampTz('started_at')->nullable();
                $table->timestampTz('completed_at')->nullable();
                $table->timestampTz('cancelled_at')->nullable();
                $table->string('cancelled_reason', 64)->nullable();
                $table->string('active_playback_id', 80)->nullable();
                $table->foreignId('displayed_by_session_id')->nullable()->constrained('wall_player_sessions')->nullOnDelete();
                $table->unsignedInteger('actual_visible_ms')->nullable();
                $table->timestampsTz();

                $table->index(['event_id', 'state', 'priority', 'id'], 'wall_presentations_queue_idx');
                $table->index(['event_id', 'media_id', 'state'], 'wall_presentations_media_state_idx');
                $table->index(['event_id', 'created_at', 'id'], 'wall_presentations_admin_list_idx');
            });

            DB::statement("ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_kind_check CHECK (kind IN ('text_notice', 'image_caption'))");
            DB::statement("ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_source_check CHECK (source IN ('whatsapp', 'admin'))");
            DB::statement("ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_style_check CHECK (visual_style IN ('royal_gold', 'navy_velvet', 'wine_gala'))");
            DB::statement("ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_mode_check CHECK (display_mode IN ('next_transition', 'show_now'))");
            DB::statement("ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_duration_check CHECK (duration_seconds BETWEEN 1 AND 120)");
            DB::statement("ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_state_check CHECK (state IN ('waiting_media', 'queued', 'displaying', 'completed', 'expired', 'cancelled'))");
            DB::statement("ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_media_kind_check CHECK ((kind = 'text_notice' AND media_id IS NULL) OR (kind = 'image_caption'))");
            DB::statement("CREATE UNIQUE INDEX wall_presentations_wa_dedupe_unique ON wall_presentations (event_id, source, source_message_id) WHERE source = 'whatsapp' AND source_message_id IS NOT NULL");
            DB::statement("CREATE UNIQUE INDEX wall_presentations_admin_op_unique ON wall_presentations (actor_id, operation_id) WHERE actor_id IS NOT NULL AND operation_id IS NOT NULL");
        }

        if (!Schema::hasTable('wall_presentation_playbacks')) {
            Schema::create('wall_presentation_playbacks', function (Blueprint $table): void {
                $table->id();
                $table->foreignId('presentation_id')->constrained('wall_presentations')->cascadeOnDelete();
                $table->foreignId('session_id')->constrained('wall_player_sessions')->cascadeOnDelete();
                $table->string('playback_id', 80);
                $table->string('event_type', 16);
                $table->unsignedInteger('visible_ms')->nullable();
                $table->timestampTz('created_at')->useCurrent();

                $table->unique(['playback_id', 'event_type'], 'wall_pres_playbacks_unique');
                $table->index(['presentation_id', 'created_at'], 'wall_pres_playbacks_pres_idx');
            });

            DB::statement("ALTER TABLE wall_presentation_playbacks ADD CONSTRAINT wall_pres_playbacks_event_check CHECK (event_type IN ('started', 'completed', 'skipped', 'failed'))");
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('wall_presentation_playbacks');
        Schema::dropIfExists('wall_presentations');
        if (Schema::hasColumn('event_counters', 'last_presentation_rev')) {
            Schema::table('event_counters', function (Blueprint $table): void {
                $table->dropColumn('last_presentation_rev');
            });
        }
    }
};
