<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * See `App\Support\Voyages\VoyageCreation`. The function of the triggers comes with `deleted_rows`.
     */
    public function up(): void
    {
        Schema::create('voyage_creations', function (Blueprint $table): void {
            $table->ulid('id');
            $table->ulid('trip_id');
            $table->ulid('voyage_id')->index();
            $table->ulid('water_route_id');
            $table->foreignUlid('created_voyage_id')->nullable()->index()->constrained('voyages')->nullOnDelete();
            $table->timestampTz('started_at')->nullable();
            $table->timestampTz('created_at')->useCurrent();

            $table->primary(['trip_id', 'id']);
        });

        foreach (['voyage_boat', 'voyage_guide'] as $table) {
            DB::statement("CREATE TRIGGER remember_deleted_row AFTER DELETE ON {$table} FOR EACH ROW EXECUTE FUNCTION remember_deleted_row()");
        }
    }

    public function down(): void
    {
        foreach (['voyage_boat', 'voyage_guide'] as $table) {
            DB::statement("DROP TRIGGER remember_deleted_row ON {$table}");
        }

        Schema::dropIfExists('voyage_creations');
    }
};
