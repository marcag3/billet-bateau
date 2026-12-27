<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PowerSyncUploadCheckInTest extends TestCase
{
    use RefreshDatabase;

    public function test_put_creates_check_in_for_booking_and_voyage(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);
        $checkInId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'check_ins',
                    'id' => $checkInId,
                    'data' => [
                        'booking_id' => $booking->getKey(),
                        'voyage_id' => $voyage->getKey(),
                        'notes' => 'Front desk',
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('check_ins', [
            'id' => $checkInId,
            'booking_id' => $booking->getKey(),
            'voyage_id' => $voyage->getKey(),
            'notes' => 'Front desk',
        ]);
    }

    public function test_patch_updates_check_in_notes(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);
        $checkIn = CheckIn::factory()->forBookingAndVoyage($booking, $voyage)->create([
            'notes' => 'Original',
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'check_ins',
                    'id' => $checkIn->getKey(),
                    'data' => [
                        'notes' => 'Updated note',
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('check_ins', [
            'id' => $checkIn->getKey(),
            'notes' => 'Updated note',
        ]);
    }

    public function test_delete_removes_check_in(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);
        $checkIn = CheckIn::factory()->forBookingAndVoyage($booking, $voyage)->create();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'check_ins',
                    'id' => $checkIn->getKey(),
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseMissing('check_ins', ['id' => $checkIn->getKey()]);
    }

    /**
     * @param  Closure(CheckIn): mixed  $change
     */
    #[DataProvider('checkInsLeftBehind')]
    public function test_delete_removes_the_check_in_of_a_booking_that_can_no_longer_board(Closure $change): void
    {
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $checkIn = CheckIn::factory()->forBookingAndVoyage($booking, $voyage)->create();
        $change($checkIn);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'check_ins',
                    'id' => $checkIn->getKey(),
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $this->assertModelMissing($checkIn);
    }

    /**
     * @return array<string, array{Closure(CheckIn): mixed}>
     */
    public static function checkInsLeftBehind(): array
    {
        return [
            'cancelled booking' => [static fn (CheckIn $checkIn) => $checkIn->booking->delete()],
            'booking on another trip' => [static fn (CheckIn $checkIn) => $checkIn->booking->update([
                'trip_id' => Trip::factory()->create(['program_id' => $checkIn->voyage->program_id])->getKey(),
            ])],
            'departure without a trip' => [static fn (CheckIn $checkIn) => $checkIn->voyage->update(['trip_id' => null])],
        ];
    }

    public function test_put_check_in_of_a_booking_moved_to_another_trip_saves_nothing(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $tripA = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $tripB = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($tripA)->create();
        $voyage = Voyage::factory()->forTrip($tripB)->create([
            'status' => VoyageStatus::Ready,
        ]);
        $checkInId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'check_ins',
                    'id' => $checkInId,
                    'data' => [
                        'booking_id' => $booking->getKey(),
                        'voyage_id' => $voyage->getKey(),
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseMissing('check_ins', ['id' => $checkInId]);
    }

    public function test_put_check_in_forbids_non_member(): void
    {
        $owner = User::factory()->create();
        $intruder = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);
        $checkInId = (string) Str::ulid();

        $this->actingAs($intruder)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'check_ins',
                    'id' => $checkInId,
                    'data' => [
                        'booking_id' => $booking->getKey(),
                        'voyage_id' => $voyage->getKey(),
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('check_ins', ['id' => $checkInId]);
    }

    public function test_put_check_in_rejects_duplicate_booking(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);
        CheckIn::factory()->forBookingAndVoyage($booking, $voyage)->create();
        $secondCheckInId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'check_ins',
                    'id' => $secondCheckInId,
                    'data' => [
                        'booking_id' => $booking->getKey(),
                        'voyage_id' => $voyage->getKey(),
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('check_ins', ['id' => $secondCheckInId]);
    }

    public function test_put_check_in_then_passenger_with_check_in_id(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);
        $checkInId = (string) Str::ulid();
        $passengerId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'check_ins',
                    'id' => $checkInId,
                    'data' => [
                        'booking_id' => $booking->getKey(),
                        'voyage_id' => $voyage->getKey(),
                    ],
                ],
                [
                    'op' => 'PUT',
                    'type' => 'passengers',
                    'id' => $passengerId,
                    'data' => [
                        'voyage_id' => $voyage->getKey(),
                        'name' => 'Guest One',
                        'booking_id' => $booking->getKey(),
                        'check_in_id' => $checkInId,
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('passengers', [
            'id' => $passengerId,
            'check_in_id' => $checkInId,
            'booking_id' => $booking->getKey(),
        ]);
    }

    public function test_delete_check_in_rejects_completed_voyage(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Completed,
            'arrived_at' => now(),
        ]);
        $checkIn = CheckIn::factory()->forBookingAndVoyage($booking, $voyage)->create();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'check_ins',
                    'id' => $checkIn->getKey(),
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('check_ins', ['id' => $checkIn->getKey()]);
    }

    /**
     * @return array{0: User, 1: Voyage, 2: Booking}
     */
    private function readyVoyageWithBooking(): array
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);

        return [$user, $voyage, $booking];
    }

    /**
     * @return array<string, mixed>
     */
    private function passengerPut(Voyage $voyage, Booking $booking, string $passengerId, string $ticketId): array
    {
        return [
            'op' => 'PUT',
            'type' => 'passengers',
            'id' => $passengerId,
            'data' => [
                'voyage_id' => $voyage->getKey(),
                'name' => 'Guest',
                'booking_id' => $booking->getKey(),
                'booking_ticket_id' => $ticketId,
            ],
        ];
    }

    public function test_two_devices_can_each_check_in_part_of_the_same_group(): void
    {
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $tickets = BookingTicket::factory()->count(2)->create(['booking_id' => $booking->getKey()]);

        foreach ($tickets as $ticket) {
            $this->actingAs($user)->postJson('/api/powersync/upload', [
                'crud' => [
                    [
                        'op' => 'PUT',
                        'type' => 'check_ins',
                        'id' => $booking->getKey(),
                        'data' => [
                            'booking_id' => $booking->getKey(),
                            'voyage_id' => $voyage->getKey(),
                        ],
                    ],
                    $this->passengerPut($voyage, $booking, (string) Str::ulid(), $ticket->getKey()),
                ],
            ])->assertOk()
                ->assertJsonPath('results.0.status', 'applied')
                ->assertJsonPath('results.1.status', 'applied');
        }

        $this->assertDatabaseCount('check_ins', 1);
        $this->assertEqualsCanonicalizing(
            $tickets->modelKeys(),
            Passenger::query()->pluck('booking_ticket_id')->all(),
        );
    }

    public function test_put_passenger_rejects_ticket_already_checked_in(): void
    {
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $ticket = BookingTicket::factory()->create(['booking_id' => $booking->getKey()]);
        Passenger::factory()->forVoyage($voyage)->create([
            'booking_id' => $booking->getKey(),
            'booking_ticket_id' => $ticket->getKey(),
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                $this->passengerPut($voyage, $booking, (string) Str::ulid(), $ticket->getKey()),
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseCount('passengers', 1);
    }

    public function test_put_passenger_rejects_ticket_of_another_booking(): void
    {
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $otherTicket = BookingTicket::factory()->create();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                $this->passengerPut($voyage, $booking, (string) Str::ulid(), $otherTicket->getKey()),
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseCount('passengers', 0);
    }

    public function test_put_passenger_stays_on_manifest_when_ticket_is_missing(): void
    {
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $passengerId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                $this->passengerPut($voyage, $booking, $passengerId, (string) Str::ulid()),
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas('passengers', [
            'id' => $passengerId,
            'booking_id' => $booking->getKey(),
            'booking_ticket_id' => null,
        ]);
    }
}
