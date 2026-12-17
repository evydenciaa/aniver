<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('inbox_messages', function (Blueprint $table): void {
            $table->string('sender_name', 120)->nullable()->after('from_me');
            $table->timestampTz('provider_sent_at')->nullable()->after('sender_name');
            $table->index(['event_id', 'sender_name'], 'inbox_messages_event_sender_idx');
        });

        Schema::table('media', function (Blueprint $table): void {
            $table->timestampTz('captured_at')->nullable()->after('duration_ms');
        });

        Schema::table('upload_files', function (Blueprint $table): void {
            $table->index(['event_id', 'original_name_private'], 'upload_files_event_name_idx');
        });
    }

    public function down(): void
    {
        Schema::table('upload_files', function (Blueprint $table): void {
            $table->dropIndex('upload_files_event_name_idx');
        });

        Schema::table('media', function (Blueprint $table): void {
            $table->dropColumn('captured_at');
        });

        Schema::table('inbox_messages', function (Blueprint $table): void {
            $table->dropIndex('inbox_messages_event_sender_idx');
            $table->dropColumn(['sender_name', 'provider_sent_at']);
        });
    }
};
