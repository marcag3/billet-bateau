<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Each slot gets the product that the app picked for it until now: the first one, by id, of its program
     * with exactly its capacity, boat type and route. The app sorts ids without regard to case.
     */
    public function up(): void
    {
        Schema::table('template_day_slots', function (Blueprint $table): void {
            $table->foreignUlid('product_id')->nullable()->constrained('products')->nullOnDelete();
        });

        DB::statement(<<<'SQL'
            UPDATE template_day_slots
            SET product_id = (
                SELECT products.id
                FROM products
                INNER JOIN template_days ON template_days.program_id = products.program_id
                WHERE template_days.id = template_day_slots.template_day_id
                    AND products.capacity = template_day_slots.capacity
                    AND products.boat_type_id IS NOT DISTINCT FROM template_day_slots.boat_type_id
                    AND products.water_route_id IS NOT DISTINCT FROM template_day_slots.water_route_id
                ORDER BY lower(products.id)
                LIMIT 1
            )
            SQL);
    }

    public function down(): void
    {
        Schema::table('template_day_slots', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('product_id');
        });
    }
};
