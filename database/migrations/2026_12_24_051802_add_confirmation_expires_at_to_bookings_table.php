<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Null means confirmed, so existing bookings stay confirmed. The time zone is kept because devices
     * compare this column with their own clock.
     */
    public function up(): void
    {
        Schema::table('bookings', function (Blueprint $table): void {
            $table->timestampTz('confirmation_expires_at')->nullable();
        });

        DB::statement('CREATE INDEX bookings_contact_email_lower_index ON bookings (lower(contact_email))');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX bookings_contact_email_lower_index');

        Schema::table('bookings', function (Blueprint $table): void {
            $table->dropColumn('confirmation_expires_at');
        });
    }
};
