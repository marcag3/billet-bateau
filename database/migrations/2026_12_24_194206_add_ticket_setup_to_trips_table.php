<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Copied from the slot of the template day when the trip is created. Null means no constraint, as for
     * every trip that already exists.
     */
    public function up(): void
    {
        Schema::table('trips', function (Blueprint $table): void {
            $table->json('ticket_setup')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('trips', function (Blueprint $table): void {
            $table->dropColumn('ticket_setup');
        });
    }
};
