<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\TicketType;
use App\Models\User;
use App\Models\WaterRoute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * What another row uses is not deleted, and staff read why: emptying the row that uses it would leave it wrong in silence,
 * or impossible to save.
 */
class PowerSyncUploadUsedRowDeletionTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
    }

    #[DataProvider('usedRows')]
    public function test_a_used_row_stays_with_what_uses_it_until_nothing_does(string $type, string $use, string $reason): void
    {
        [$used, $user] = $this->usedRow($use);

        $this->uploadDeletion($type, $used)
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors.id.0', $reason);

        // The database too, for a row that arrives at the same instant.
        $this->assertThrows(
            fn () => DB::transaction(fn () => DB::table($type)->where('id', $used->getKey())->delete()),
            QueryException::class,
        );
        $this->assertModelExists($used);
        $this->assertSame($user->getAttributes(), $user->fresh()?->getAttributes());

        $user->delete();
        $this->uploadDeletion($type, $used)->assertJsonPath('results.0.status', 'applied');
        $this->assertModelMissing($used);
    }

    public function test_a_program_is_deleted_with_all_that_its_rows_use(): void
    {
        foreach (self::usedRows() as [$type, $use]) {
            $this->usedRow($use);
        }

        $this->program->delete();

        foreach (['boats', 'boat_types', 'products', 'template_day_slots', 'ticket_types', 'water_routes'] as $table) {
            $this->assertDatabaseEmpty($table);
        }
    }

    /**
     * @return array<string, array{string, string, string}>
     */
    public static function usedRows(): array
    {
        return [
            'boat type of a boat' => ['boat_types', 'boat', 'Cannot delete a boat type that is still used by a boat, retired or not.'],
            'boat type of a retired boat' => ['boat_types', 'retired boat', 'Cannot delete a boat type that is still used by a boat, retired or not.'],
            'boat type of a product' => ['boat_types', 'product with a boat type', 'Cannot delete a boat type that is still used by a product.'],
            'water route of a product' => ['water_routes', 'product with a route', 'Cannot delete a water route that is still used by a product.'],
            'product of a template day' => ['products', 'slot', 'Cannot delete a product that is still used by a template day.'],
            'ticket type that another depends on' => ['ticket_types', 'ticket type', 'Cannot delete a ticket type that another one depends on.'],
        ];
    }

    /**
     * @return array{Model, Model} the used row, then the one that uses it
     */
    private function usedRow(string $use): array
    {
        $ofProgram = ['program_id' => $this->program->getKey()];
        $boatType = fn (): BoatType => BoatType::factory()->create($ofProgram);
        $slot = function () use ($ofProgram): array {
            $product = Product::factory()->forProgram($this->program)->create();
            $templateDay = TemplateDay::factory()->create($ofProgram);

            return [$product, TemplateDaySlot::factory()->forTemplateDay($templateDay)->create(['product_id' => $product->getKey()])];
        };

        [$used, $user] = match ($use) {
            'boat' => [$used = $boatType(), Boat::factory()->create([...$ofProgram, 'boat_type_id' => $used->getKey()])],
            'retired boat' => [$used = $boatType(), Boat::factory()->create([...$ofProgram, 'boat_type_id' => $used->getKey(), 'retired_at' => now()])],
            'product with a boat type' => [$used = $boatType(), Product::factory()->forProgram($this->program)->create(['boat_type_id' => $used->getKey()])],
            'product with a route' => [$used = WaterRoute::factory()->create($ofProgram), Product::factory()->forProgram($this->program)->create(['water_route_id' => $used->getKey()])],
            'slot' => $slot(),
            'ticket type' => [
                $used = TicketType::factory()->create($ofProgram),
                TicketType::factory()->create([...$ofProgram, 'depends_on_ticket_type_id' => $used->getKey(), 'max_per_reference_ticket' => 2]),
            ],
        };

        return [$used, $user->refresh()];
    }

    private function uploadDeletion(string $type, Model $row): TestResponse
    {
        return $this->actingAs($this->staff)->postJson('/api/powersync/upload', [
            'crud' => [['op' => 'DELETE', 'type' => $type, 'id' => $row->getKey()]],
        ])->assertOk();
    }
}
