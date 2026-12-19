<?php
declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('wall_presentations')) {
            DB::statement('ALTER TABLE wall_presentations DROP CONSTRAINT IF EXISTS wall_presentations_state_check');
            DB::statement(
                "ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_state_check CHECK (state IN ('waiting_media', 'queued', 'displaying', 'completed', 'interrupted', 'expired', 'cancelled'))"
            );
        }

        if (Schema::hasTable('wall_presentation_playbacks')) {
            DB::statement('ALTER TABLE wall_presentation_playbacks DROP CONSTRAINT IF EXISTS wall_pres_playbacks_event_check');
            DB::statement(
                "ALTER TABLE wall_presentation_playbacks ADD CONSTRAINT wall_pres_playbacks_event_check CHECK (event_type IN ('started', 'completed', 'skipped', 'interrupted', 'failed'))"
            );
            DB::statement(
                'CREATE INDEX IF NOT EXISTS wall_pres_playbacks_owner_idx ON wall_presentation_playbacks (presentation_id, session_id, playback_id, event_type)'
            );
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('wall_presentation_playbacks')) {
            DB::statement('DROP INDEX IF EXISTS wall_pres_playbacks_owner_idx');
            DB::table('wall_presentation_playbacks')
                ->where('event_type', 'interrupted')
                ->update(['event_type' => 'failed']);
            DB::statement('ALTER TABLE wall_presentation_playbacks DROP CONSTRAINT IF EXISTS wall_pres_playbacks_event_check');
            DB::statement(
                "ALTER TABLE wall_presentation_playbacks ADD CONSTRAINT wall_pres_playbacks_event_check CHECK (event_type IN ('started', 'completed', 'skipped', 'failed'))"
            );
        }

        if (Schema::hasTable('wall_presentations')) {
            DB::table('wall_presentations')
                ->where('state', 'interrupted')
                ->update(['state' => 'expired']);
            DB::statement('ALTER TABLE wall_presentations DROP CONSTRAINT IF EXISTS wall_presentations_state_check');
            DB::statement(
                "ALTER TABLE wall_presentations ADD CONSTRAINT wall_presentations_state_check CHECK (state IN ('waiting_media', 'queued', 'displaying', 'completed', 'expired', 'cancelled'))"
            );
        }
    }
};
