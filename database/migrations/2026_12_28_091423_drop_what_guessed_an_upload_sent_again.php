<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const array TABLES = ['passengers', 'booking_tickets'];

    /**
     * `upload_journal` knows what was received. `deleted_rows` only keeps the boats and guides of departures, to put them
     * back on one that left.
     */
    public function up(): void
    {
        foreach (self::TABLES as $table) {
            DB::statement("DROP TRIGGER remember_deleted_row ON {$table}");
        }

        DB::table('deleted_rows')->whereIn('table_name', self::TABLES)->delete();

        Schema::table('voyage_creations', function (Blueprint $table): void {
            $table->dropColumn('started_at');
        });
    }

    /**
     * Brings back the structure, not the traces of the rows deleted before.
     */
    public function down(): void
    {
        Schema::table('voyage_creations', function (Blueprint $table): void {
            $table->timestampTz('started_at')->nullable();
        });

        foreach (self::TABLES as $table) {
            DB::statement("CREATE TRIGGER remember_deleted_row AFTER DELETE ON {$table} FOR EACH ROW EXECUTE FUNCTION remember_deleted_row()");
        }
    }
};
