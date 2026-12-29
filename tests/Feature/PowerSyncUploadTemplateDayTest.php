<?php

namespace Tests\Feature;

use App\Models\BoatType;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\User;
use App\Models\WaterRoute;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class PowerSyncUploadTemplateDayTest extends TestCase
{
    use RefreshDatabase;

    public function test_put_creates_template_day_for_program_manager(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $templateDayId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'template_days',
                    'id' => $templateDayId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'name' => 'Standard Saturday',
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('template_days', [
            'id' => $templateDayId,
            'program_id' => $program->getKey(),
            'name' => 'Standard Saturday',
        ]);
    }

    public function test_put_template_day_forbids_non_member_program(): void
    {
        $owner = User::factory()->create();
        $intruder = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $templateDayId = (string) Str::ulid();

        $this->actingAs($intruder)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'template_days',
                    'id' => $templateDayId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'name' => 'Blocked',
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('template_days', ['id' => $templateDayId]);
    }

    public function test_put_creates_template_day_slot(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $templateDay = TemplateDay::factory()->forProgram($program)->create();
        $boatType = BoatType::factory()->create(['program_id' => $program->getKey()]);
        $route = WaterRoute::factory()->create(['program_id' => $program->getKey()]);
        $slotId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'template_day_slots',
                    'id' => $slotId,
                    'data' => [
                        'template_day_id' => $templateDay->getKey(),
                        'sort_order' => 1,
                        'departure_time' => '10:15:00',
                        'capacity' => 20,
                        'boat_type_id' => $boatType->getKey(),
                        'water_route_id' => $route->getKey(),
                        'internal_notes' => 'Bring extra life jackets',
                        'ticket_setup' => json_encode([
                            'policy' => 'custom',
                            'allowed_ticket_type_ids' => [(string) Str::ulid()],
                            'min_per_booking' => 1,
                            'max_per_booking' => 6,
                        ]),
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('template_day_slots', [
            'id' => $slotId,
            'template_day_id' => $templateDay->getKey(),
            'departure_time' => '10:15:00',
            'capacity' => 20,
            'internal_notes' => 'Bring extra life jackets',
        ]);

        $slot = TemplateDaySlot::query()->whereKey($slotId)->first();
        $this->assertNotNull($slot);
        $this->assertIsArray($slot->ticket_setup);
        $this->assertSame('custom', $slot->ticket_setup['policy']);
    }

    public function test_put_template_day_slot_rejects_short_departure_time(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $templateDay = TemplateDay::factory()->forProgram($program)->create();
        $slotId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'template_day_slots',
                    'id' => $slotId,
                    'data' => [
                        'template_day_id' => $templateDay->getKey(),
                        'sort_order' => 1,
                        'departure_time' => '09:00',
                        'capacity' => 20,
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('template_day_slots', ['id' => $slotId]);
    }

    public function test_put_template_day_slot_accepts_full_departure_time(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $templateDay = TemplateDay::factory()->forProgram($program)->create();
        $slotId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'template_day_slots',
                    'id' => $slotId,
                    'data' => [
                        'template_day_id' => $templateDay->getKey(),
                        'sort_order' => 1,
                        'departure_time' => '09:00:00',
                        'capacity' => 20,
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('template_day_slots', [
            'id' => $slotId,
            'departure_time' => '09:00:00',
        ]);
    }

    /**
     * @param  array<string, mixed>|string|int  $ticketSetup
     */
    #[TestWith([['not', 'an', 'object'], 'The ticket setup cannot be read. Set it again in the trip or the template day.'])]
    #[TestWith(['{bad', 'The ticket setup cannot be read. Set it again in the trip or the template day.'])]
    #[TestWith([12, 'The ticket setup cannot be read. Set it again in the trip or the template day.'])]
    #[TestWith([['policy' => 'custom'], 'Select at least one ticket type in the ticket setup.'])]
    #[TestWith([['policy' => 'defaults', 'min_per_booking' => -1], 'The minimum tickets per booking must be a whole number, 0 or more.'])]
    #[TestWith([['policy' => 'defaults', 'max_per_booking' => 1.5], 'The maximum tickets per booking must be a whole number, 0 or more.'])]
    public function test_the_refusal_of_a_ticket_setup_says_what_to_do(array|string|int $ticketSetup, string $reason): void
    {
        $user = User::factory()->create();
        $templateDay = TemplateDay::factory()->forProgram(Program::factory()->withOwner($user)->create())->create();
        $slotId = (string) Str::ulid();

        $this->actingAs($user)->withHeader('Accept-Language', 'en')->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'template_day_slots',
                    'id' => $slotId,
                    'data' => [
                        'template_day_id' => $templateDay->getKey(),
                        'sort_order' => 1,
                        'departure_time' => '10:15:00',
                        'capacity' => 20,
                        'ticket_setup' => $ticketSetup,
                    ],
                ],
            ],
        ])->assertOk()
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['data.ticket_setup' => [$reason]]);

        $this->assertDatabaseMissing('template_day_slots', ['id' => $slotId]);
    }

    public function test_put_template_day_slot_accepts_constraints_without_a_maximum(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $templateDay = TemplateDay::factory()->forProgram($program)->create();
        $slotId = (string) Str::ulid();
        $constraints = [
            'policy' => 'custom',
            'allowed_ticket_type_ids' => [(string) Str::ulid()],
            'min_per_booking' => 2,
            'max_per_booking' => null,
            'notes' => null,
        ];

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [[
                'op' => 'PUT',
                'type' => 'template_day_slots',
                'id' => $slotId,
                'data' => [
                    'template_day_id' => $templateDay->getKey(),
                    'sort_order' => 1,
                    'departure_time' => '10:15:00',
                    'capacity' => 20,
                    'ticket_setup' => json_encode($constraints),
                ],
            ]],
        ])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $this->assertEquals($constraints, TemplateDaySlot::query()->findOrFail($slotId)->ticket_setup);
    }

    public function test_put_template_day_slot_rejects_overlong_internal_notes(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $templateDay = TemplateDay::factory()->forProgram($program)->create();
        $slotId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'template_day_slots',
                    'id' => $slotId,
                    'data' => [
                        'template_day_id' => $templateDay->getKey(),
                        'sort_order' => 1,
                        'departure_time' => '10:15:00',
                        'capacity' => 20,
                        'internal_notes' => str_repeat('x', 2001),
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('template_day_slots', ['id' => $slotId]);
    }

    public function test_put_template_day_slot_keeps_the_product_that_staff_chose(): void
    {
        $templateDay = $this->templateDay();
        $chosen = $this->productWithTwin($templateDay->program);
        $slotId = (string) Str::ulid();

        $this->uploadSlot($templateDay, 'PUT', $slotId, [
            'template_day_id' => $templateDay->getKey(),
            'sort_order' => 1,
            'departure_time' => '10:15:00',
            'capacity' => 8,
            'product_id' => $chosen->getKey(),
        ])->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas('template_day_slots', ['id' => $slotId, 'product_id' => $chosen->getKey()]);
    }

    public function test_patch_changes_the_product_of_a_template_day_slot(): void
    {
        $templateDay = $this->templateDay();
        $slot = TemplateDaySlot::factory()->forTemplateDay($templateDay)->create();
        $product = Product::factory()->forProgram($templateDay->program)->create();

        $this->uploadSlot($templateDay, 'PATCH', $slot->getKey(), ['product_id' => $product->getKey()])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame($product->getKey(), $slot->refresh()->product_id);
    }

    /**
     * @param  'PUT'|'PATCH'  $operation
     */
    #[TestWith(['PUT'])]
    #[TestWith(['PATCH'])]
    public function test_template_day_slot_refuses_the_product_of_another_program(string $operation): void
    {
        $templateDay = $this->templateDay();
        $slot = TemplateDaySlot::factory()->forTemplateDay($templateDay)->create();

        $this->uploadSlot($templateDay, $operation, $slot->getKey(), ['product_id' => Product::factory()->create()->getKey()])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['data.product_id' => [__('Product must belong to the same program.')]]);

        $this->assertNull($slot->refresh()->product_id);
    }

    public function test_template_day_slot_whose_product_was_deleted_meanwhile_is_kept_with_a_warning(): void
    {
        $templateDay = $this->templateDay();
        $slotId = (string) Str::ulid();

        $this->uploadSlot($templateDay, 'PUT', $slotId, [
            'template_day_id' => $templateDay->getKey(),
            'sort_order' => 1,
            'departure_time' => '10:15:00',
            'capacity' => 8,
            'product_id' => (string) Str::ulid(),
        ])
            ->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.0.warnings', [__('The product of this slot no longer exists. Choose another one in the template day.')]);

        $this->assertDatabaseHas('template_day_slots', ['id' => $slotId, 'product_id' => null]);
    }

    public function test_deleting_a_product_keeps_its_template_day_slots(): void
    {
        $templateDay = $this->templateDay();
        $product = Product::factory()->forProgram($templateDay->program)->create();
        $slot = TemplateDaySlot::factory()->forTemplateDay($templateDay)->create(['product_id' => $product->getKey()]);

        $this->actingAs($templateDay->program->users()->firstOrFail())->postJson('/api/powersync/upload', [
            'crud' => [['op' => 'DELETE', 'type' => 'products', 'id' => $product->getKey()]],
        ])->assertJsonPath('results.0.status', 'applied');

        $this->assertModelMissing($product);
        $this->assertNull($slot->refresh()->product_id);
    }

    public function test_slot_queued_before_products_gets_the_first_product_that_matches(): void
    {
        $templateDay = $this->templateDay();
        $twin = $this->productWithTwin($templateDay->program);
        $first = Product::query()->whereKeyNot($twin->getKey())->sole();
        $slotId = (string) Str::ulid();

        $this->uploadSlot($templateDay, 'PUT', $slotId, [
            'template_day_id' => $templateDay->getKey(),
            'sort_order' => 1,
            'departure_time' => '10:15:00',
            'capacity' => 8,
        ])->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas('template_day_slots', ['id' => $slotId, 'product_id' => $first->getKey()]);
    }

    public function test_slot_queued_before_products_without_a_match_is_kept_without_a_product(): void
    {
        $templateDay = $this->templateDay();
        $boatType = BoatType::factory()->create(['program_id' => $templateDay->program_id]);
        Product::factory()->forProgram($templateDay->program)->create(['capacity' => 8, 'boat_type_id' => $boatType->getKey()]);
        Product::factory()->create(['capacity' => 8]);
        $slotId = (string) Str::ulid();

        $this->uploadSlot($templateDay, 'PUT', $slotId, [
            'template_day_id' => $templateDay->getKey(),
            'sort_order' => 1,
            'departure_time' => '10:15:00',
            'capacity' => 8,
        ])->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas('template_day_slots', ['id' => $slotId, 'product_id' => null]);
    }

    public function test_change_queued_before_products_moves_the_slot_to_the_matching_product(): void
    {
        $templateDay = $this->templateDay();
        [$before, $after] = Product::factory()->forProgram($templateDay->program)
            ->forEachSequence(['capacity' => 8], ['capacity' => 12])->create();
        $slot = TemplateDaySlot::factory()->forTemplateDay($templateDay)
            ->create(['capacity' => 8, 'product_id' => $before->getKey()]);

        $this->uploadSlot($templateDay, 'PATCH', $slot->getKey(), ['capacity' => 12])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame($after->getKey(), $slot->refresh()->product_id);
    }

    /**
     * @param  'PUT'|'PATCH'  $operation
     */
    #[TestWith(['PUT'])]
    #[TestWith(['PATCH'])]
    public function test_write_without_a_product_keeps_the_one_of_the_slot(string $operation): void
    {
        $templateDay = $this->templateDay();
        $chosen = $this->productWithTwin($templateDay->program);
        $slot = TemplateDaySlot::factory()->forTemplateDay($templateDay)
            ->create(['capacity' => 8, 'product_id' => $chosen->getKey()]);

        $this->uploadSlot($templateDay, $operation, $slot->getKey(), ['departure_time' => '16:00:00', 'capacity' => 8])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame('16:00:00', $slot->refresh()->departure_time);
        $this->assertSame($chosen->getKey(), $slot->product_id);
    }

    private function templateDay(): TemplateDay
    {
        return TemplateDay::factory()->forProgram(Program::factory()->withOwner(User::factory()->create())->create())->create();
    }

    /**
     * Two products of 8 seats: only a choice tells the second one, returned here, from the first.
     */
    private function productWithTwin(Program $program): Product
    {
        return Product::factory()->forProgram($program)
            ->forEachSequence(['id' => '01kvks0y662h1f30ggctbp0es6'], ['id' => '01MAKXZGGEX6QXAM4REQ9E8A86'])
            ->create(['capacity' => 8])
            ->last();
    }

    /**
     * @param  array<string, mixed>  $data
     * @return TestResponse<JsonResponse>
     */
    private function uploadSlot(TemplateDay $templateDay, string $operation, string $slotId, array $data): TestResponse
    {
        return $this->actingAs($templateDay->program->users()->firstOrFail())->postJson('/api/powersync/upload', [
            'crud' => [['op' => $operation, 'type' => 'template_day_slots', 'id' => $slotId, 'data' => $data]],
        ])->assertOk();
    }

    public function test_put_creates_template_day_date(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $templateDay = TemplateDay::factory()->forProgram($program)->create();
        $rowId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'template_day_dates',
                    'id' => $rowId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'template_day_id' => $templateDay->getKey(),
                        'service_date' => '2026-07-04',
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('template_day_dates', [
            'id' => $rowId,
            'program_id' => $program->getKey(),
            'template_day_id' => $templateDay->getKey(),
        ]);
    }

    public function test_put_trip_with_product_in_same_program(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $boatType = BoatType::factory()->create(['program_id' => $program->getKey()]);
        $route = WaterRoute::factory()->create(['program_id' => $program->getKey()]);
        $product = Product::factory()->forProgram($program)->create([
            'boat_type_id' => $boatType->getKey(),
            'water_route_id' => $route->getKey(),
            'capacity' => 12,
        ]);
        $tripId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'trips',
                    'id' => $tripId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'scheduled_departure_at' => '2026-08-10T15:30:00.000Z',
                        'product_id' => $product->getKey(),
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('trips', [
            'id' => $tripId,
            'product_id' => $product->getKey(),
        ]);
    }
}
