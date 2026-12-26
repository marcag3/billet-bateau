<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * The former 24-hour reminder counts as the early one, so nobody is reminded twice at deploy.
     */
    public function up(): void
    {
        Schema::table('bookings', function (Blueprint $table): void {
            $table->renameColumn('departure_reminder_sent_at', 'early_reminder_sent_at');
        });

        Schema::table('bookings', function (Blueprint $table): void {
            $table->timestamp('morning_reminder_sent_at')->nullable();
            $table->timestamp('departure_informed_at')->nullable();
            $table->timestamp('attendance_confirmed_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('bookings', function (Blueprint $table): void {
            $table->dropColumn([
                'morning_reminder_sent_at',
                'departure_informed_at',
                'attendance_confirmed_at',
            ]);
        });

        Schema::table('bookings', function (Blueprint $table): void {
            $table->renameColumn('early_reminder_sent_at', 'departure_reminder_sent_at');
        });
    }
};
