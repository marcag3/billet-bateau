<?php

namespace Tests\Feature;

use App\Models\BoatType;
use App\Models\Booking;
use App\Models\Product;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class PowerSyncUploadTripWaterRouteTest extends TestCase
{
    use RefreshDatabase;

    public function test_put_creates_trip_for_program_manager(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $boatType = BoatType::factory()->create(['program_id' => $program->getKey()]);
        $route = WaterRoute::factory()->create(['program_id' => $program->getKey()]);
        $productId = (string) Str::ulid();
        $tripId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'products',
                    'id' => $productId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'name' => 'Test product',
                        'capacity' => 12,
                        'boat_type_id' => $boatType->getKey(),
                        'water_route_id' => $route->getKey(),
                    ],
                ],
                [
                    'op' => 'PUT',
                    'type' => 'trips',
                    'id' => $tripId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'scheduled_departure_at' => '2026-08-10T15:30:00.000Z',
                        'product_id' => $productId,
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('products', [
            'id' => $productId,
            'program_id' => $program->getKey(),
            'capacity' => 12,
            'boat_type_id' => $boatType->getKey(),
            'water_route_id' => $route->getKey(),
        ]);

        $this->assertDatabaseHas('trips', [
            'id' => $tripId,
            'program_id' => $program->getKey(),
            'product_id' => $productId,
        ]);
    }

    public function test_put_trip_keeps_its_booking_constraints_when_sent_again_without_them(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $product = Product::factory()->create(['program_id' => $program->getKey()]);
        // A type deleted since the template was saved must not lose the trip.
        $constraints = [
            'policy' => 'custom',
            'allowed_ticket_type_ids' => [(string) Str::ulid()],
            'min_per_booking' => 2,
            'max_per_booking' => null,
            'notes' => 'School groups',
        ];
        $entry = [
            'op' => 'PUT',
            'type' => 'trips',
            'id' => (string) Str::ulid(),
            'data' => [
                'program_id' => $program->getKey(),
                'scheduled_departure_at' => '2026-08-10T15:30:00.000Z',
                'product_id' => $product->getKey(),
            ],
        ];
        $constrained = $entry;
        $constrained['data']['ticket_setup'] = json_encode($constraints);

        $this->actingAs($user)->postJson('/api/powersync/upload', ['crud' => [$constrained, $entry]])
            ->assertOk()
            ->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.1.status', 'applied');

        $this->assertEquals($constraints, Trip::query()->findOrFail($entry['id'])->ticket_setup);
    }

    public function test_put_trip_rejects_malformed_booking_constraints(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $product = Product::factory()->create(['program_id' => $program->getKey()]);
        $tripId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [[
                'op' => 'PUT',
                'type' => 'trips',
                'id' => $tripId,
                'data' => [
                    'program_id' => $program->getKey(),
                    'scheduled_departure_at' => '2026-08-10T15:30:00.000Z',
                    'product_id' => $product->getKey(),
                    'ticket_setup' => json_encode(['policy' => 'custom']),
                ],
            ]],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('trips', ['id' => $tripId]);
    }

    public function test_patch_trip_changes_and_removes_the_constraints_that_guests_see(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create(['slug' => 'constrained']);
        [$adult, $child] = TicketType::factory()->count(2)->forProgram($program)->create();
        $trip = Trip::factory()->forProgram($program)->withTicketConstraints([$adult->getKey()], min: 2)
            ->create(['scheduled_departure_at' => now()->addWeek()->startOfMinute()]);
        $booking = Booking::factory()->create([
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'attendance_confirmed_at' => now(),
        ]);
        $bookingBefore = $booking->refresh()->getAttributes();

        $this->actingAs($user)->patchTrip($trip, [
            // The app sends the departure again, in its own format.
            'scheduled_departure_at' => $trip->scheduled_departure_at->toIso8601ZuluString('millisecond'),
            'ticket_setup' => json_encode([
                'policy' => 'custom',
                'allowed_ticket_type_ids' => [$child->getKey()],
                'min_per_booking' => 3,
                'max_per_booking' => 5,
                'notes' => null,
            ]),
        ])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $this->getJson('/api/public/programs/constrained/booking-options')
            ->assertJsonPath('data.trips.0.ticket_constraints', [
                'allowed_ticket_type_ids' => [$child->getKey()],
                'min_per_booking' => 3,
                'max_per_booking' => 5,
            ]);
        $this->assertSame($bookingBefore, $booking->refresh()->getAttributes());

        $this->patchTrip($trip, ['ticket_setup' => null])->assertJsonPath('results.0.status', 'applied');

        $this->getJson('/api/public/programs/constrained/booking-options')
            ->assertJsonPath('data.trips.0.id', $trip->getKey())
            ->assertJsonPath('data.trips.0.ticket_constraints', null);
    }

    public function test_patch_trip_without_constraints_keeps_them(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->forProgram($program)->withTicketConstraints(['adult'], min: 2)->create();
        $constraints = $trip->ticket_setup;

        $this->actingAs($user)->patchTrip($trip, ['scheduled_departure_at' => '2026-08-10T15:30:00.000Z'])
            ->assertOk()->assertJsonPath('results.0.status', 'applied');

        $trip->refresh();
        $this->assertSame('2026-08-10T15:30:00.000Z', $trip->scheduled_departure_at->utc()->format('Y-m-d\TH:i:s.v\Z'));
        $this->assertEquals($constraints, $trip->ticket_setup);
    }

    public function test_patch_trip_rejects_malformed_constraints(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->forProgram($program)->withTicketConstraints(['adult'], min: 2)->create();
        $constraints = $trip->ticket_setup;

        $this->actingAs($user)->patchTrip($trip, ['ticket_setup' => json_encode(['policy' => 'custom'])])
            ->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertEquals($constraints, $trip->refresh()->ticket_setup);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function patchTrip(Trip $trip, array $data): TestResponse
    {
        return $this->postJson('/api/powersync/upload', [
            'crud' => [['op' => 'PATCH', 'type' => 'trips', 'id' => $trip->getKey(), 'data' => $data]],
        ]);
    }

    public function test_put_new_trip_without_product_id_is_unprocessable(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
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
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('trips', ['id' => $tripId]);
    }

    public function test_put_trip_forbids_non_member_program(): void
    {
        $owner = User::factory()->create();
        $intruder = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $tripId = (string) Str::ulid();
        $product = Product::factory()->forProgram($program)->create();

        $this->actingAs($intruder)->postJson('/api/powersync/upload', [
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
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('trips', ['id' => $tripId]);
    }

    public function test_delete_removes_trip_for_program_manager(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->forProgram($program)->create();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'trips',
                    'id' => $trip->getKey(),
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseMissing('trips', ['id' => $trip->getKey()]);
    }

    public function test_delete_trip_without_booking_keeps_its_voyage(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'trips',
                    'id' => $trip->getKey(),
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $this->assertModelMissing($trip);
        $this->assertDatabaseHas('voyages', ['id' => $voyage->getKey(), 'trip_id' => null]);
    }

    public function test_delete_trip_unprocessable_when_booking_references_trip(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->forProgram($program)->create();
        Booking::factory()->forTrip($trip)->create();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'trips',
                    'id' => $trip->getKey(),
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('trips', ['id' => $trip->getKey()]);
    }

    public function test_delete_trip_is_rejected_with_its_reason_when_its_only_booking_is_cancelled(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->forProgram($program)->create();
        Booking::factory()->forTrip($trip)->create()->delete();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'trips',
                    'id' => $trip->getKey(),
                ],
            ],
        ])->assertOk()
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['trip' => ['This trip has bookings and cannot be deleted.']]);

        $this->assertDatabaseHas('trips', ['id' => $trip->getKey()]);
    }

    public function test_delete_trip_forbids_non_member(): void
    {
        $owner = User::factory()->create();
        $intruder = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $trip = Trip::factory()->forProgram($program)->create();

        $this->actingAs($intruder)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'trips',
                    'id' => $trip->getKey(),
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('trips', ['id' => $trip->getKey()]);
    }

    public function test_put_creates_water_route_for_program_manager(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $routeId = (string) Str::ulid();
        $trace = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.5540,45.5080]]}';

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'water_routes',
                    'id' => $routeId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'name' => 'Canal loop',
                        'duration_minutes' => 90,
                        'trace' => $trace,
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('water_routes', [
            'id' => $routeId,
            'program_id' => $program->getKey(),
            'name' => 'Canal loop',
            'duration_minutes' => 90,
        ]);
    }

    public function test_put_water_route_forbids_non_member(): void
    {
        $owner = User::factory()->create();
        $intruder = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $routeId = (string) Str::ulid();
        $trace = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.5540,45.5080]]}';

        $this->actingAs($intruder)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'water_routes',
                    'id' => $routeId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'name' => 'Intruder route',
                        'duration_minutes' => 60,
                        'trace' => $trace,
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('water_routes', ['id' => $routeId]);
    }

    #[TestWith(['en', 'The trace of the route cannot be read. Draw it again on the map.'])]
    #[TestWith(['fr', 'Le tracé du parcours est illisible. Tracez-le de nouveau sur la carte.'])]
    public function test_the_refusal_of_a_trace_that_is_not_a_line_says_what_to_do(string $locale, string $reason): void
    {
        $user = User::factory()->create();
        $route = WaterRoute::factory()->for(Program::factory()->withOwner($user))->create();

        foreach ([
            'not a trace',
            '{"type":"Point","coordinates":[-73.5673,45.5017]}',
            '{"type":"LineString","coordinates":[[-73.5673,45.5017]]}',
            '{"type":"LineString","coordinates":[]}',
        ] as $trace) {
            $this->actingAs($user)->withHeader('Accept-Language', $locale)->postJson('/api/powersync/upload', [
                'crud' => [
                    ['op' => 'PATCH', 'type' => 'water_routes', 'id' => $route->getKey(), 'data' => ['trace' => $trace]],
                ],
            ])->assertOk()->assertJsonPath('results.0.errors.trace', [$reason]);
        }
    }

    public function test_only_a_trace_sent_empty_erases_the_one_of_the_route(): void
    {
        $user = User::factory()->create();
        $route = WaterRoute::factory()->for(Program::factory()->withOwner($user))->create();
        $patch = fn (array $data): TestResponse => $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [['op' => 'PATCH', 'type' => 'water_routes', 'id' => $route->getKey(), 'data' => $data]],
        ])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $patch(['name' => 'Canal']);
        $this->assertCount(2, $route->refresh()->trace->getPoints());

        $patch(['trace' => null]);
        $this->assertNull($route->refresh()->trace);

        $patch(['trace' => '{"type":"LineString","coordinates":[[-73.61,45.61],[-73.62,45.62],[-73.63,45.63]]}']);
        $this->assertCount(3, $route->refresh()->trace->getPoints());
    }

    public function test_patch_updates_water_route_name(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $route = WaterRoute::factory()->create(['program_id' => $program->getKey(), 'name' => 'Old']);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'water_routes',
                    'id' => $route->getKey(),
                    'data' => [
                        'name' => 'Renamed',
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('water_routes', [
            'id' => $route->getKey(),
            'name' => 'Renamed',
        ]);
    }

    public function test_delete_removes_water_route_for_program_manager(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $route = WaterRoute::factory()->create(['program_id' => $program->getKey()]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'water_routes',
                    'id' => $route->getKey(),
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseMissing('water_routes', ['id' => $route->getKey()]);
    }

    public function test_delete_water_route_unprocessable_when_voyage_references_it(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->forProgram($program)->create();
        $route = WaterRoute::factory()->create(['program_id' => $program->getKey()]);
        Voyage::factory()->forTrip($trip, $route)->create();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'water_routes',
                    'id' => $route->getKey(),
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('water_routes', ['id' => $route->getKey()]);
    }

    public function test_put_trip_rejects_product_from_other_program(): void
    {
        $user = User::factory()->create();
        $programA = Program::factory()->withOwner($user)->create();
        $programB = Program::factory()->withOwner($user)->create();
        $productB = Product::factory()->forProgram($programB)->create();
        $tripId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'trips',
                    'id' => $tripId,
                    'data' => [
                        'program_id' => $programA->getKey(),
                        'scheduled_departure_at' => '2026-08-10T15:30:00.000Z',
                        'product_id' => $productB->getKey(),
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('trips', ['id' => $tripId]);
    }

    public function test_put_product_rejects_invalid_boat_type_ulid_returns_unprocessable(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $route = WaterRoute::factory()->create(['program_id' => $program->getKey()]);
        $productId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'products',
                    'id' => $productId,
                    'data' => [
                        'program_id' => $program->getKey(),
                        'name' => 'Bad boat type',
                        'capacity' => 10,
                        'boat_type_id' => 'not-a-ulid',
                        'water_route_id' => $route->getKey(),
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('products', ['id' => $productId]);
    }
}
