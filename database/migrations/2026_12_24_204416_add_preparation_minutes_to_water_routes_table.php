<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Part of `duration_minutes`, the total shown to the public. The rest is the time on the water, so a
     * route of 15 minutes or less gets no preparation.
     */
    public function up(): void
    {
        Schema::table('water_routes', function (Blueprint $table): void {
            $table->unsignedInteger('preparation_minutes')->default(15);
        });

        DB::table('water_routes')->where('duration_minutes', '<=', 15)->update(['preparation_minutes' => 0]);
    }

    public function down(): void
    {
        Schema::table('water_routes', function (Blueprint $table): void {
            $table->dropColumn('preparation_minutes');
        });
    }
};
