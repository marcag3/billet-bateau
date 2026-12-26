<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * What the ticket cost when it was booked. Without a value in `is_pay_what_you_can`, the price was not recorded.
     */
    public function up(): void
    {
        Schema::table('booking_tickets', function (Blueprint $table) {
            $table->integer('price_cents')->nullable();
            $table->boolean('is_pay_what_you_can')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('booking_tickets', function (Blueprint $table) {
            $table->dropColumn(['price_cents', 'is_pay_what_you_can']);
        });
    }
};
