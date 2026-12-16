<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('media', function (Blueprint $table): void {
            $table->id();
            $table->string('public_id', 40)->unique();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->foreignId('source_id')->unique()->constrained('media_sources');
            $table->string('media_type', 16);
            $table->string('mime', 120)->nullable();
            $table->unsignedInteger('width')->nullable();
            $table->unsignedInteger('height')->nullable();
            $table->unsignedInteger('duration_ms')->nullable();
            $table->unsignedBigInteger('bytes')->default(0);
            $table->string('storage_key', 255);
            $table->string('checksum_sha256', 64)->nullable();
            $table->string('processing_status', 24)->default('received');
            $table->string('safety_status', 24)->default('pending');
            $table->timestampTz('first_published_at')->nullable();
            $table->unsignedBigInteger('published_sequence')->nullable();
            $table->unsignedBigInteger('public_version')->default(0);
            $table->unsignedInteger('active_generation')->default(0);
            $table->string('error_code', 64)->nullable();
            $table->timestampsTz();

            $table->unique(['event_id', 'published_sequence'], 'media_event_pub_seq_unique');
            $table->index(['event_id', 'checksum_sha256'], 'media_event_checksum_idx');
        });

        DB::statement("ALTER TABLE media ADD CONSTRAINT media_type_check CHECK (media_type IN ('image', 'video'))");
        DB::statement("ALTER TABLE media ADD CONSTRAINT media_processing_status_check CHECK (processing_status IN ('received', 'queued', 'downloading', 'processing', 'validating', 'ready', 'retrying', 'failed'))");
        DB::statement("ALTER TABLE media ADD CONSTRAINT media_safety_status_check CHECK (safety_status IN ('pending', 'approved', 'quarantined', 'rejected'))");
        DB::statement('CREATE INDEX idx_media_event_pub_seq ON media (event_id, published_sequence DESC) WHERE published_sequence IS NOT NULL');
        DB::statement('CREATE INDEX idx_media_event_type_pub_seq ON media (event_id, media_type, published_sequence DESC) WHERE published_sequence IS NOT NULL');
        DB::statement('CREATE INDEX idx_media_admin_created ON media (event_id, created_at DESC, id DESC)');

        Schema::create('media_editorial', function (Blueprint $table): void {
            $table->unsignedBigInteger('media_id')->primary();
            $table->boolean('hidden')->default(false);
            $table->boolean('featured')->default(false);
            $table->unsignedBigInteger('feature_sequence')->nullable()->unique();
            $table->timestampTz('featured_at')->nullable();
            $table->timestampTz('hidden_at')->nullable();
            $table->foreignId('updated_by')->nullable()->constrained('users');
            $table->unsignedBigInteger('revision')->default(0);
            $table->timestampTz('updated_at')->useCurrent();

            $table->foreign('media_id')->references('id')->on('media')->cascadeOnDelete();
        });

        DB::statement('ALTER TABLE media_editorial ADD CONSTRAINT media_editorial_featured_seq_check CHECK (featured = (feature_sequence IS NOT NULL))');
        DB::statement('CREATE INDEX idx_media_editorial_featured ON media_editorial (feature_sequence DESC, media_id) WHERE featured AND NOT hidden');

        Schema::create('media_variants', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('media_id')->constrained('media')->cascadeOnDelete();
            $table->string('variant_key', 32);
            $table->unsignedInteger('generation');
            $table->string('storage_key', 255);
            $table->string('mime', 120);
            $table->unsignedInteger('width');
            $table->unsignedInteger('height');
            $table->unsignedBigInteger('bytes');
            $table->string('checksum_sha256', 64);
            $table->boolean('confirmed')->default(false);
            $table->timestampTz('created_at')->useCurrent();

            $table->unique(['media_id', 'variant_key', 'generation'], 'media_variants_key_gen_unique');
        });

        Schema::create('processing_runs', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('media_id')->constrained('media')->cascadeOnDelete();
            $table->string('stage', 24);
            $table->unsignedInteger('generation');
            $table->string('state', 24)->default('pending');
            $table->unsignedInteger('attempts')->default(0);
            $table->timestampTz('lease_until')->nullable();
            $table->unsignedBigInteger('fencing_token')->default(0);
            $table->timestampTz('started_at')->nullable();
            $table->timestampTz('finished_at')->nullable();
            $table->unsignedInteger('duration_ms')->nullable();
            $table->string('error_code', 64)->nullable();
            $table->text('error_detail')->nullable();
            $table->timestampsTz();

            $table->unique(['media_id', 'stage', 'generation'], 'processing_runs_stage_gen_unique');
            $table->index(['state', 'lease_until'], 'processing_runs_lease_idx');
        });

        DB::statement("ALTER TABLE processing_runs ADD CONSTRAINT processing_runs_stage_check CHECK (stage IN ('download', 'process', 'publish'))");
        DB::statement("ALTER TABLE processing_runs ADD CONSTRAINT processing_runs_state_check CHECK (state IN ('pending', 'running', 'succeeded', 'retrying', 'failed'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('processing_runs');
        Schema::dropIfExists('media_variants');
        Schema::dropIfExists('media_editorial');
        Schema::dropIfExists('media');
    }
};
