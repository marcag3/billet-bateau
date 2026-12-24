<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('passengers', function (Blueprint $table) {
            $table->foreignUlid('booking_ticket_id')
                ->nullable()
                ->unique()
                ->after('booking_id')
                ->constrained('booking_tickets')
                ->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('passengers', function (Blueprint $table) {
            $table->dropConstrainedForeignId('booking_ticket_id');
        });
    }
};
