<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::table('media', function (Blueprint $table): void {
            $table->timestampTz('deleted_at')->nullable();
            $table->timestampTz('purged_at')->nullable();
        });
        DB::statement('CREATE INDEX idx_media_pending_purge ON media (deleted_at) WHERE deleted_at IS NOT NULL AND purged_at IS NULL');
        // Preserve selected interval; change the previous default (5) to the requested initial interval.
        DB::table('wall_settings')->where('feature_interval', 5)->update(['feature_interval' => 10, 'revision' => DB::raw('revision + 1'), 'updated_at' => now()]);
        DB::statement('ALTER TABLE wall_settings ALTER COLUMN feature_interval SET DEFAULT 10');
    }
    public function down(): void {
        // Removing the tombstone column would resurrect records with no asset: fail closed.
        if (DB::table('media')->whereNotNull('deleted_at')->exists()) {
            throw new RuntimeException('Cannot roll back permanent deletion tombstones; use a forward migration.');
        }
        DB::statement('DROP INDEX IF EXISTS idx_media_pending_purge');
        Schema::table('media', fn (Blueprint $table) => $table->dropColumn(['deleted_at', 'purged_at']));
        DB::statement('ALTER TABLE wall_settings ALTER COLUMN feature_interval SET DEFAULT 5');
    }
};
