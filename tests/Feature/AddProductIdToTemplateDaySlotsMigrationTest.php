<?php

namespace Tests\Feature;

use App\Models\BoatType;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\WaterRoute;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AddProductIdToTemplateDaySlotsMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_existing_slots_get_the_product_that_the_app_picked_for_them(): void
    {
        $program = Program::factory()->create();
        $boatTypeId = BoatType::factory()->create(['program_id' => $program->getKey()])->getKey();
        $routeId = WaterRoute::factory()->create(['program_id' => $program->getKey()])->getKey();
        Product::factory()->create(['capacity' => 8]);
        Product::factory()->forProgram($program)->forEachSequence(
            // Two that match the same slot: the newer one first, and the older one in lower case.
            ['id' => '01MAKXZGGEX6QXAM4REQ9E8A86', 'capacity' => 8],
            ['id' => '01kvks0y662h1f30ggctbp0es6', 'capacity' => 8],
            ['id' => '01MAKXZGGEX6QXAM4REQ9E8A87', 'capacity' => 8, 'boat_type_id' => $boatTypeId, 'water_route_id' => $routeId],
        )->create();
        $slots = TemplateDaySlot::factory()->forTemplateDay(TemplateDay::factory()->forProgram($program)->create())->forEachSequence(
            ['capacity' => 8],
            ['capacity' => 8, 'boat_type_id' => $boatTypeId, 'water_route_id' => $routeId],
            ['capacity' => 8, 'boat_type_id' => $boatTypeId],
            ['capacity' => 9],
        )->create();
        $migration = $this->migration();
        $migration->down();

        $migration->up();

        $this->assertSame(
            ['01kvks0y662h1f30ggctbp0es6', '01MAKXZGGEX6QXAM4REQ9E8A87', null, null],
            $slots->map(fn (TemplateDaySlot $slot): ?string => $slot->refresh()->product_id)->all(),
        );
    }

    private function migration(): Migration
    {
        return require database_path('migrations/2026_12_25_013015_add_product_id_to_template_day_slots_table.php');
    }
}
