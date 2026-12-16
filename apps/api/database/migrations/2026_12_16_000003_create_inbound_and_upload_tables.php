<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('inbox_messages', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->string('provider', 40)->default('evolution_go');
            $table->string('instance_id', 120);
            $table->string('group_id', 160);
            $table->string('message_id', 180);
            $table->string('participant', 160);
            $table->string('sender_alt', 160)->nullable();
            $table->string('kind', 16);
            $table->text('text_body')->nullable();
            $table->text('caption')->nullable();
            $table->string('quoted_message_id', 180)->nullable();
            $table->text('media_ref_encrypted')->nullable();
            $table->timestampTz('media_ref_expires_at')->nullable();
            $table->string('spool_key', 255)->nullable();
            $table->timestampTz('received_at')->useCurrent();
            $table->string('status', 24)->default('received');
            $table->string('error_code', 64)->nullable();
            $table->timestampsTz();

            $table->unique(['provider', 'instance_id', 'group_id', 'message_id'], 'inbox_messages_dedupe_unique');
            $table->index(['event_id', 'kind', 'received_at'], 'inbox_messages_event_kind_idx');
            $table->index(['event_id', 'status', 'received_at'], 'inbox_messages_status_idx');
        });

        DB::statement("ALTER TABLE inbox_messages ADD CONSTRAINT inbox_kind_check CHECK (kind IN ('image', 'video', 'text'))");
        DB::statement("ALTER TABLE inbox_messages ADD CONSTRAINT inbox_status_check CHECK (status IN ('received', 'queued', 'processed', 'ignored', 'failed'))");

        Schema::create('upload_batches', function (Blueprint $table): void {
            $table->id();
            $table->string('public_id', 40)->unique();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->foreignId('actor_id')->constrained('users');
            $table->string('operation_id', 120);
            $table->string('policy', 24)->default('manual_review');
            $table->string('state', 24)->default('open');
            $table->unsignedInteger('declared_files')->default(0);
            $table->unsignedBigInteger('declared_bytes')->default(0);
            $table->timestampsTz();

            $table->unique(['event_id', 'actor_id', 'operation_id'], 'upload_batches_op_unique');
            $table->index(['event_id', 'created_at'], 'upload_batches_event_created_idx');
        });

        DB::statement("ALTER TABLE upload_batches ADD CONSTRAINT upload_batches_policy_check CHECK (policy IN ('auto_publish', 'manual_review'))");
        DB::statement("ALTER TABLE upload_batches ADD CONSTRAINT upload_batches_state_check CHECK (state IN ('open', 'uploading', 'processing', 'completed', 'partial_failed', 'canceled'))");

        Schema::create('upload_files', function (Blueprint $table): void {
            $table->id();
            $table->string('public_id', 40)->unique();
            $table->foreignId('batch_id')->constrained('upload_batches')->cascadeOnDelete();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->foreignId('actor_id')->constrained('users');
            $table->string('client_file_id', 120);
            $table->string('tus_id', 160)->nullable()->unique();
            $table->string('original_name_private', 255);
            $table->string('declared_kind', 16);
            $table->string('declared_mime', 120)->nullable();
            $table->unsignedBigInteger('declared_bytes');
            $table->unsignedBigInteger('received_bytes')->default(0);
            $table->string('checksum_sha256', 64)->nullable();
            $table->string('storage_key', 255)->nullable();
            $table->string('state', 24)->default('selected');
            $table->string('error_code', 64)->nullable();
            $table->string('error_message', 255)->nullable();
            $table->timestampTz('expires_at');
            $table->timestampTz('finalized_at')->nullable();
            $table->timestampsTz();

            $table->unique(['batch_id', 'client_file_id'], 'upload_files_batch_client_unique');
            $table->index(['event_id', 'state', 'expires_at'], 'upload_files_gc_idx');
        });

        DB::statement("ALTER TABLE upload_files ADD CONSTRAINT upload_files_kind_check CHECK (declared_kind IN ('image', 'video'))");
        DB::statement("ALTER TABLE upload_files ADD CONSTRAINT upload_files_state_check CHECK (state IN ('selected', 'uploading', 'received', 'processing', 'published', 'failed', 'canceled'))");
        DB::statement('ALTER TABLE upload_files ADD CONSTRAINT upload_files_bytes_check CHECK (declared_bytes > 0 AND received_bytes >= 0)');

        Schema::create('media_sources', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->string('kind', 16);
            $table->foreignId('whatsapp_inbox_id')->nullable()->unique()->constrained('inbox_messages');
            $table->foreignId('upload_file_id')->nullable()->unique()->constrained('upload_files');
            $table->timestampTz('created_at')->useCurrent();
        });

        DB::statement("ALTER TABLE media_sources ADD CONSTRAINT media_sources_origin_check CHECK ((kind = 'whatsapp' AND whatsapp_inbox_id IS NOT NULL AND upload_file_id IS NULL) OR (kind = 'manual' AND upload_file_id IS NOT NULL AND whatsapp_inbox_id IS NULL))");
    }

    public function down(): void
    {
        Schema::dropIfExists('media_sources');
        Schema::dropIfExists('upload_files');
        Schema::dropIfExists('upload_batches');
        Schema::dropIfExists('inbox_messages');
    }
};
