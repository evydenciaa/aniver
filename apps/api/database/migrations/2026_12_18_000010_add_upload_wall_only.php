<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('upload_batches', function (Blueprint $table): void {
            $table->boolean('wall_only')->default(false);
        });

        Schema::table('upload_files', function (Blueprint $table): void {
            $table->boolean('wall_only')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('upload_files', function (Blueprint $table): void {
            $table->dropColumn('wall_only');
        });

        Schema::table('upload_batches', function (Blueprint $table): void {
            $table->dropColumn('wall_only');
        });
    }
};
