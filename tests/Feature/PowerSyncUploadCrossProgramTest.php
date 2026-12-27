<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Guide;
use App\Models\Passenger;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * A staff member of one program must not be able to rewrite another program's rows
 * by uploading a PUT with a foreign row id and their own parent ids.
 */
class PowerSyncUploadCrossProgramTest extends TestCase
{
    use RefreshDatabase;

    private User $attacker;

    private Program $attackerProgram;

    private Program $victimProgram;

    protected function setUp(): void
    {
        parent::setUp();

        $this->attacker = User::factory()->create();
        $this->attackerProgram = Program::factory()->withOwner($this->attacker)->create();
        $this->victimProgram = Program::factory()->withOwner(User::factory()->create())->create();
    }

    public function test_put_rejects_moving_another_programs_boat_type(): void
    {
        $boatType = BoatType::factory()->create(['program_id' => $this->victimProgram->getKey(), 'name' => 'Victim']);

        $this->upload('PUT', 'boat_types', $boatType->getKey(), [
            'program_id' => $this->attackerProgram->getKey(),
            'name' => 'Hijacked',
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('boat_types', [
            'id' => $boatType->getKey(),
            'program_id' => $this->victimProgram->getKey(),
            'name' => 'Victim',
        ]);
    }

    public function test_put_rejects_creating_a_boat_in_another_program(): void
    {
        $boatId = (string) Str::ulid();

        $this->upload('PUT', 'boats', $boatId, [
            'name' => 'Planted',
            'capacity' => 4,
            'program_id' => $this->victimProgram->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('boats', ['id' => $boatId]);
    }

    public function test_put_rejects_moving_own_boat_into_another_program(): void
    {
        $boat = Boat::factory()->create(['program_id' => $this->attackerProgram->getKey()]);

        $this->upload('PUT', 'boats', $boat->getKey(), [
            'name' => 'Moved',
            'capacity' => 4,
            'program_id' => $this->victimProgram->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('boats', ['id' => $boat->getKey(), 'program_id' => $this->attackerProgram->getKey()]);
    }

    public function test_put_rejects_boat_with_another_programs_boat_type(): void
    {
        $foreignBoatType = BoatType::factory()->create(['program_id' => $this->victimProgram->getKey()]);
        $boatId = (string) Str::ulid();

        $response = $this->upload('PUT', 'boats', $boatId, [
            'name' => 'Borrowed type',
            'capacity' => 4,
            'boat_type_id' => $foreignBoatType->getKey(),
            'program_id' => $this->attackerProgram->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertSame(
            ['Boat type must belong to the same program.'],
            $response->json('results.0.errors')['data.boat_type_id'] ?? null,
        );

        $this->assertDatabaseMissing('boats', ['id' => $boatId]);
    }

    #[DataProvider('writesOfAWaterRoute')]
    public function test_rejects_the_water_route_of_another_program(string $op, string $type): void
    {
        $row = $type === 'products'
            ? Product::factory()->create(['program_id' => $this->attackerProgram->getKey()])
            : TemplateDaySlot::factory()->create([
                'template_day_id' => TemplateDay::factory()->forProgram($this->attackerProgram)->create()->getKey(),
            ]);
        $foreignRoute = WaterRoute::factory()->create(['program_id' => $this->victimProgram->getKey()]);

        $response = $this->upload($op, $type, $row->getKey(), ['water_route_id' => $foreignRoute->getKey()])
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertSame(
            ['Water route must belong to the same program.'],
            $response->json('results.0.errors')['data.water_route_id'] ?? null,
        );
        $this->assertDatabaseMissing($type, ['water_route_id' => $foreignRoute->getKey()]);
    }

    /**
     * @return array<string, array{string, string}>
     */
    public static function writesOfAWaterRoute(): array
    {
        return [
            'PUT products' => ['PUT', 'products'],
            'PATCH products' => ['PATCH', 'products'],
            'PUT template_day_slots' => ['PUT', 'template_day_slots'],
            'PATCH template_day_slots' => ['PATCH', 'template_day_slots'],
        ];
    }

    public function test_patch_rejects_moving_own_boat_into_another_program(): void
    {
        $boat = Boat::factory()->create(['program_id' => $this->attackerProgram->getKey()]);

        $this->upload('PATCH', 'boats', $boat->getKey(), [
            'program_id' => $this->victimProgram->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('boats', ['id' => $boat->getKey(), 'program_id' => $this->attackerProgram->getKey()]);
    }

    public function test_put_rejects_moving_another_programs_booking_ticket(): void
    {
        $victimTicket = BookingTicket::factory()->create([
            'booking_id' => Booking::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
            'ticket_type_id' => TicketType::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
            'name' => 'Victim passenger',
        ]);
        $attackerBooking = Booking::factory()->create(['program_id' => $this->attackerProgram->getKey()]);
        $attackerTicketType = TicketType::factory()->create(['program_id' => $this->attackerProgram->getKey()]);

        $this->upload('PUT', 'booking_tickets', $victimTicket->getKey(), [
            'booking_id' => $attackerBooking->getKey(),
            'ticket_type_id' => $attackerTicketType->getKey(),
            'name' => 'Stolen',
            'country' => 'CA',
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('booking_tickets', [
            'id' => $victimTicket->getKey(),
            'booking_id' => $victimTicket->booking_id,
            'name' => 'Victim passenger',
        ]);
    }

    public function test_put_rejects_moving_another_programs_passenger(): void
    {
        $victimPassenger = Passenger::factory()->create([
            'voyage_id' => $this->voyageIn($this->victimProgram)->getKey(),
        ]);
        $attackerVoyage = $this->voyageIn($this->attackerProgram);

        $this->upload('PUT', 'passengers', $victimPassenger->getKey(), [
            'voyage_id' => $attackerVoyage->getKey(),
            'name' => 'Stolen',
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('passengers', [
            'id' => $victimPassenger->getKey(),
            'voyage_id' => $victimPassenger->voyage_id,
        ]);
    }

    public function test_put_rejects_moving_another_programs_check_in(): void
    {
        $victimCheckIn = CheckIn::factory()->create([
            'voyage_id' => $this->voyageIn($this->victimProgram)->getKey(),
            'booking_id' => Booking::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
        ]);
        $trip = Trip::factory()->create([
            'program_id' => $this->attackerProgram->getKey(),
            'product_id' => Product::factory()->create(['program_id' => $this->attackerProgram->getKey()])->getKey(),
        ]);
        $attackerVoyage = Voyage::factory()->forTrip($trip)->create();
        $attackerBooking = Booking::factory()->create([
            'program_id' => $this->attackerProgram->getKey(),
            'trip_id' => $trip->getKey(),
        ]);

        $this->upload('PUT', 'check_ins', $victimCheckIn->getKey(), [
            'voyage_id' => $attackerVoyage->getKey(),
            'booking_id' => $attackerBooking->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('check_ins', [
            'id' => $victimCheckIn->getKey(),
            'voyage_id' => $victimCheckIn->voyage_id,
        ]);
    }

    public function test_put_rejects_moving_another_programs_voyage_guide_assignment(): void
    {
        $victimVoyage = $this->voyageIn($this->victimProgram);
        $assignmentId = (string) Str::ulid();
        DB::table('voyage_guide')->insert([
            'id' => $assignmentId,
            'voyage_id' => $victimVoyage->getKey(),
            'guide_id' => Guide::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $attackerVoyage = $this->voyageIn($this->attackerProgram);
        $attackerGuide = Guide::factory()->create(['program_id' => $this->attackerProgram->getKey()]);

        $this->upload('PUT', 'voyage_guide', $assignmentId, [
            'voyage_id' => $attackerVoyage->getKey(),
            'guide_id' => $attackerGuide->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('voyage_guide', ['id' => $assignmentId, 'voyage_id' => $victimVoyage->getKey()]);
    }

    public function test_put_rejects_moving_another_programs_voyage_boat_assignment(): void
    {
        $victimVoyage = $this->voyageIn($this->victimProgram);
        $assignmentId = (string) Str::ulid();
        DB::table('voyage_boat')->insert([
            'id' => $assignmentId,
            'voyage_id' => $victimVoyage->getKey(),
            'boat_id' => Boat::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $attackerVoyage = $this->voyageIn($this->attackerProgram);
        $attackerBoat = Boat::factory()->create(['program_id' => $this->attackerProgram->getKey()]);

        $this->upload('PUT', 'voyage_boat', $assignmentId, [
            'voyage_id' => $attackerVoyage->getKey(),
            'boat_id' => $attackerBoat->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('voyage_boat', ['id' => $assignmentId, 'voyage_id' => $victimVoyage->getKey()]);
    }

    public function test_put_rejects_passenger_linked_to_another_programs_check_in(): void
    {
        $foreignCheckIn = CheckIn::factory()->create([
            'voyage_id' => $this->voyageIn($this->victimProgram)->getKey(),
            'booking_id' => Booking::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
        ]);
        $passengerId = (string) Str::ulid();

        $this->upload('PUT', 'passengers', $passengerId, [
            'voyage_id' => $this->voyageIn($this->attackerProgram)->getKey(),
            'name' => 'Linked',
            'check_in_id' => $foreignCheckIn->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('passengers', ['id' => $passengerId]);
    }

    public function test_patch_rejects_cancelling_booking_with_another_programs_voyage(): void
    {
        $booking = Booking::factory()->create(['program_id' => $this->attackerProgram->getKey()]);
        $foreignVoyage = $this->voyageIn($this->victimProgram);

        $this->upload('PATCH', 'bookings', $booking->getKey(), [
            'cancelled_by_voyage_id' => $foreignVoyage->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('bookings', ['id' => $booking->getKey(), 'cancelled_by_voyage_id' => null]);
    }

    /**
     * @param  list<string>  $columns
     */
    #[DataProvider('columnsThatPlaceADeparture')]
    public function test_patch_rejects_moving_a_departure_into_another_program(array $columns, bool $managesBoth, bool $hasTrip): void
    {
        if ($managesBoth) {
            $this->victimProgram->users()->attach($this->attacker);
        }

        $voyage = $hasTrip
            ? $this->voyageIn($this->attackerProgram)
            : Voyage::factory()->adHoc($this->attacker, WaterRoute::factory()->create(['program_id' => $this->attackerProgram->getKey()]))->create();
        $before = $voyage->fresh()->getAttributes();
        $foreignTrip = Trip::factory()->forProgram($this->victimProgram)->create();
        $destination = [
            'program_id' => $this->victimProgram->getKey(),
            'trip_id' => $foreignTrip->getKey(),
            'water_route_id' => WaterRoute::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
        ];

        $this->upload('PATCH', 'voyages', $voyage->getKey(), Arr::only($destination, $columns))
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertSame($before, $voyage->fresh()->getAttributes());
        $this->assertDatabaseMissing('voyages', ['trip_id' => $foreignTrip->getKey()]);
    }

    /**
     * @return iterable<string, array{list<string>, bool, bool}>
     */
    public static function columnsThatPlaceADeparture(): iterable
    {
        $combinations = [
            ['trip_id'],
            ['water_route_id'],
            ['program_id'],
            ['trip_id', 'water_route_id'],
            ['trip_id', 'program_id'],
            ['water_route_id', 'program_id'],
            ['trip_id', 'water_route_id', 'program_id'],
        ];

        foreach ($combinations as $columns) {
            foreach (['staff of one program' => false, 'staff of both programs' => true] as $staff => $managesBoth) {
                foreach (['with a trip' => true, 'without a trip' => false] as $departure => $hasTrip) {
                    yield implode(' + ', $columns).", {$staff}, {$departure}" => [$columns, $managesBoth, $hasTrip];
                }
            }
        }
    }

    public function test_patch_rejects_moving_a_departure_into_another_program_with_an_empty_program(): void
    {
        $voyage = $this->voyageIn($this->attackerProgram);

        $this->upload('PATCH', 'voyages', $voyage->getKey(), [
            'program_id' => null,
            'trip_id' => null,
            'water_route_id' => WaterRoute::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('voyages', [
            'id' => $voyage->getKey(),
            'program_id' => $this->attackerProgram->getKey(),
            'trip_id' => $voyage->trip_id,
        ]);
    }

    public function test_patch_moves_a_departure_to_another_trip_of_its_program_even_when_sent_again(): void
    {
        $voyage = $this->voyageIn($this->attackerProgram);
        $data = [
            'program_id' => $this->attackerProgram->getKey(),
            'trip_id' => Trip::factory()->forProgram($this->attackerProgram)->create()->getKey(),
            'water_route_id' => WaterRoute::factory()->create(['program_id' => $this->attackerProgram->getKey()])->getKey(),
        ];

        $this->upload('PATCH', 'voyages', $voyage->getKey(), $data)->assertJsonPath('results.0.status', 'applied');
        $this->upload('PATCH', 'voyages', $voyage->getKey(), $data)->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas('voyages', ['id' => $voyage->getKey(), ...$data]);
    }

    public function test_put_does_not_move_an_existing_departure_into_another_program(): void
    {
        $this->victimProgram->users()->attach($this->attacker);
        $voyage = $this->voyageIn($this->attackerProgram);
        $before = $voyage->fresh()->getAttributes();

        $this->upload('PUT', 'voyages', $voyage->getKey(), [
            'program_id' => $this->victimProgram->getKey(),
            'trip_id' => Trip::factory()->forProgram($this->victimProgram)->create()->getKey(),
            'water_route_id' => WaterRoute::factory()->create(['program_id' => $this->victimProgram->getKey()])->getKey(),
        ]);

        $this->assertSame($before, $voyage->fresh()->getAttributes());
    }

    #[DataProvider('rowsOfATripOrDeparture')]
    public function test_patch_rejects_moving_a_row_to_a_parent_of_another_program(string $type, string $column): void
    {
        [$own, $foreign] = array_map(function (Program $program): array {
            $voyage = $this->voyageIn($program);
            $booking = Booking::factory()->create(['program_id' => $program->getKey(), 'trip_id' => $voyage->trip_id]);

            return [
                'trip_id' => $voyage->trip_id,
                'voyage_id' => $voyage->getKey(),
                'booking_id' => $booking->getKey(),
                'product_id' => $voyage->trip->product_id,
            ];
        }, [$this->attackerProgram, $this->victimProgram]);

        $id = match ($type) {
            'trips' => $own['trip_id'],
            'bookings' => $own['booking_id'],
            'booking_tickets' => BookingTicket::factory()->create([
                'booking_id' => $own['booking_id'],
                'ticket_type_id' => TicketType::factory()->create(['program_id' => $this->attackerProgram->getKey()])->getKey(),
            ])->getKey(),
            'passengers' => Passenger::factory()->create(['voyage_id' => $own['voyage_id']])->getKey(),
            'check_ins' => CheckIn::factory()->create(Arr::only($own, ['voyage_id', 'booking_id']))->getKey(),
        };

        $this->upload('PATCH', $type, $id, [$column => $foreign[$column]])
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas($type, ['id' => $id, $column => $own[$column]]);
    }

    /**
     * @return array<string, array{string, string}>
     */
    public static function rowsOfATripOrDeparture(): array
    {
        return [
            'trips to a product' => ['trips', 'product_id'],
            'bookings to a trip' => ['bookings', 'trip_id'],
            'booking_tickets to a booking' => ['booking_tickets', 'booking_id'],
            'passengers to a departure' => ['passengers', 'voyage_id'],
            'check_ins to a departure' => ['check_ins', 'voyage_id'],
            'check_ins to a booking' => ['check_ins', 'booking_id'],
        ];
    }

    /**
     * @param  list<string>  $columns
     */
    #[DataProvider('writesThatPlaceARow')]
    public function test_staff_of_both_programs_cannot_move_a_row_from_one_to_the_other(string $op, string $type, array $columns): void
    {
        $this->victimProgram->users()->attach($this->attacker);
        [$own, $foreign] = array_map(function (Program $program): array {
            $voyage = $this->voyageIn($program);

            return [
                'voyage_id' => $voyage->getKey(),
                'booking_id' => Booking::factory()->create(['program_id' => $program->getKey(), 'trip_id' => $voyage->trip_id])->getKey(),
                'ticket_type_id' => TicketType::factory()->create(['program_id' => $program->getKey()])->getKey(),
                'boat_id' => Boat::factory()->create(['program_id' => $program->getKey()])->getKey(),
                'guide_id' => Guide::factory()->create(['program_id' => $program->getKey()])->getKey(),
            ];
        }, [$this->attackerProgram, $this->victimProgram]);
        $parents = Arr::only($own, $columns);
        $id = (string) Str::ulid();

        match ($type) {
            'booking_tickets' => BookingTicket::factory()->create(['id' => $id, ...$parents]),
            'passengers' => Passenger::factory()->create(['id' => $id, ...$parents]),
            'check_ins' => CheckIn::factory()->create(['id' => $id, ...$parents]),
            'voyage_boat', 'voyage_guide' => DB::table($type)->insert(['id' => $id, ...$parents]),
        };

        $this->upload($op, $type, $id, [
            ...$type === 'passengers' ? ['name' => 'Moved'] : [],
            ...Arr::only($foreign, $columns),
        ])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors.authorization', ['This action is unauthorized.']);

        $this->assertDatabaseHas($type, ['id' => $id, ...$parents]);
    }

    /**
     * @return array<string, array{string, string, list<string>}>
     */
    public static function writesThatPlaceARow(): array
    {
        return [
            'PATCH booking_tickets' => ['PATCH', 'booking_tickets', ['booking_id', 'ticket_type_id']],
            'PUT passengers' => ['PUT', 'passengers', ['voyage_id']],
            'PATCH passengers' => ['PATCH', 'passengers', ['voyage_id']],
            'PUT check_ins' => ['PUT', 'check_ins', ['voyage_id', 'booking_id']],
            'PATCH check_ins' => ['PATCH', 'check_ins', ['voyage_id', 'booking_id']],
            'PUT voyage_boat' => ['PUT', 'voyage_boat', ['voyage_id', 'boat_id']],
            'PUT voyage_guide' => ['PUT', 'voyage_guide', ['voyage_id', 'guide_id']],
        ];
    }

    private function voyageIn(Program $program): Voyage
    {
        return Voyage::factory()->forTrip(Trip::factory()->forProgram($program)->create())->create();
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function upload(string $op, string $type, string $id, array $data): TestResponse
    {
        return $this->actingAs($this->attacker)->postJson('/api/powersync/upload', [
            'crud' => [
                ['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data],
            ],
        ])->assertOk();
    }
}
