<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Two devices offline may each board the same guest: both boardings are kept.
     */
    public function up(): void
    {
        Schema::table('passengers', function (Blueprint $table) {
            $table->index('booking_ticket_id');
            $table->dropUnique(['booking_ticket_id']);
        });
    }

    /**
     * Fails once a ticket has two boardings: which one to delete is not for a migration to decide.
     */
    public function down(): void
    {
        Schema::table('passengers', function (Blueprint $table) {
            $table->unique('booking_ticket_id');
            $table->dropIndex(['booking_ticket_id']);
        });
    }
};
