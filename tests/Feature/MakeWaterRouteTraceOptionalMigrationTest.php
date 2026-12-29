<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\WaterRoute;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class MakeWaterRouteTraceOptionalMigrationTest extends TestCase
{
    use RefreshDatabase;

    private const string INVENTED = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.554,45.508]]}';

    private const string LONGER = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.554,45.508],[-73.55,45.51]]}';

    private const string ONE_POINT = '{"type":"LineString","coordinates":[[-73.55,45.51]]}';

    private const string NO_POINT = '{"type":"LineString","coordinates":[]}';

    public function test_only_the_traces_that_nobody_drew_are_emptied(): void
    {
        $migration = $this->migration();
        $migration->down();
        $invented = $this->routeWithTrace(self::INVENTED);
        $drawn = $this->routeWithTrace(self::LONGER);
        $onePoint = $this->routeWithTrace(self::ONE_POINT);
        $noPoint = $this->routeWithTrace(self::NO_POINT);

        $migration->up();

        $this->assertNull($this->traceOf($invented));
        $this->assertSame(self::LONGER, $this->traceOf($drawn));
        $this->assertNull($this->traceOf($onePoint));
        $this->assertNull($this->traceOf($noPoint));

        $migration->down();

        $this->assertSame(self::INVENTED, $this->traceOf($invented));
        $this->assertSame(self::LONGER, $this->traceOf($drawn));
    }

    #[TestWith([self::ONE_POINT])]
    #[TestWith([self::NO_POINT])]
    public function test_the_database_refuses_a_line_of_less_than_two_points(string $trace): void
    {
        $this->expectException(QueryException::class);
        $this->expectExceptionMessage('water_routes_trace_has_two_points');

        $this->routeWithTrace($trace);
    }

    private function routeWithTrace(string $trace): WaterRoute
    {
        $route = WaterRoute::factory()->for(Program::factory())->create();
        DB::update('UPDATE water_routes SET trace = ST_GeomFromGeoJSON(?) WHERE id = ?', [$trace, $route->id]);

        return $route;
    }

    private function traceOf(WaterRoute $route): ?string
    {
        return DB::table('water_routes')->where('id', $route->id)->value(DB::raw('ST_AsGeoJSON(trace)'));
    }

    private function migration(): Migration
    {
        return require database_path('migrations/2026_12_29_035847_make_trace_optional_in_water_routes_table.php');
    }
}
