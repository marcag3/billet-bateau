<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** What the app saved for a route that nobody had drawn, as the column was required. */
    private const string INVENTED_TRACE = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.5540,45.5080]]}';

    /**
     * A route may have no trace. The invented ones are emptied, and so are the lines of less than two points: no form
     * saved any, and the constraint would refuse them.
     */
    public function up(): void
    {
        Schema::table('water_routes', function (Blueprint $table): void {
            $table->geometry('trace', subtype: 'LINESTRING', srid: 4326)->nullable()->change();
        });

        DB::update(
            'UPDATE water_routes SET trace = NULL WHERE ST_NPoints(trace) < 2 OR ST_OrderingEquals(trace, ST_GeomFromGeoJSON(?))',
            [self::INVENTED_TRACE],
        );
        DB::statement('ALTER TABLE water_routes ADD CONSTRAINT water_routes_trace_has_two_points CHECK (ST_NPoints(trace) >= 2)');
    }

    /**
     * The column is required again: a route without a trace gets the invented one back, as the app did before.
     */
    public function down(): void
    {
        DB::statement('ALTER TABLE water_routes DROP CONSTRAINT water_routes_trace_has_two_points');
        DB::update('UPDATE water_routes SET trace = ST_GeomFromGeoJSON(?) WHERE trace IS NULL', [self::INVENTED_TRACE]);

        Schema::table('water_routes', function (Blueprint $table): void {
            $table->geometry('trace', subtype: 'LINESTRING', srid: 4326)->nullable(false)->change();
        });
    }
};
