<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('voyage_aliases', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('voyage_id')->constrained('voyages')->cascadeOnDelete();
            $table->timestamps();

            $table->index(['voyage_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('voyage_aliases');
    }
};
