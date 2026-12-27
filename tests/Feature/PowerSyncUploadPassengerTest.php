<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class PowerSyncUploadPassengerTest extends TestCase
{
    use RefreshDatabase;

    /**
     * It sends a check-in before the passengers, and takes it off after them: the server no longer knows this type.
     */
    public function test_an_app_not_updated_boards_a_guest_and_takes_them_off_although_its_check_ins_are_refused(): void
    {
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $ticket = BookingTicket::factory()->create(['booking_id' => $booking->getKey()]);
        $passengerId = (string) Str::ulid();
        $boarding = $this->passengerPut($voyage, $booking, $passengerId, $ticket->getKey());
        $boarding['data']['check_in_id'] = $booking->getKey();
        $checkIn = ['op' => 'PUT', 'type' => 'check_ins', 'id' => $booking->getKey(), 'data' => [
            'booking_id' => $booking->getKey(),
            'voyage_id' => $voyage->getKey(),
        ]];

        foreach (range(1, 2) as $_) {
            $this->actingAs($user)->postJson('/api/powersync/upload', ['crud' => [$checkIn, $boarding]])
                ->assertOk()
                ->assertJsonPath('results.*.status', ['rejected', 'applied'])
                ->assertJsonPath('results.1.warnings', null);

            $this->assertSame($passengerId, Passenger::query()->whereBelongsTo($booking)->sole()->getKey());
        }

        $this->actingAs($user)->postJson('/api/powersync/upload', ['crud' => [
            ['op' => 'DELETE', 'type' => 'passengers', 'id' => $passengerId],
            ['op' => 'DELETE', 'type' => 'check_ins', 'id' => $booking->getKey()],
        ]])->assertOk()->assertJsonPath('results.*.status', ['applied', 'rejected']);

        $this->assertDatabaseEmpty('passengers');
    }

    public function test_a_booking_is_deleted_only_once_nobody_is_on_board_with_it(): void
    {
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $passenger = Passenger::factory()->forVoyage($voyage)->create(['booking_id' => $booking->getKey()]);
        $deletion = ['op' => 'DELETE', 'type' => 'bookings', 'id' => $booking->getKey()];

        $this->actingAs($user)->postJson('/api/powersync/upload', ['crud' => [$deletion]])
            ->assertOk()
            ->assertJsonPath('results.0.status', 'rejected');
        $this->assertNotSoftDeleted($booking);

        $this->actingAs($user)->postJson('/api/powersync/upload', ['crud' => [
            ['op' => 'DELETE', 'type' => 'passengers', 'id' => $passenger->getKey()],
            $deletion,
        ]])->assertOk()->assertJsonPath('results.*.status', ['applied', 'applied']);
        $this->assertSoftDeleted($booking);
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
                'crud' => [$this->passengerPut($voyage, $booking, (string) Str::ulid(), $ticket->getKey())],
            ])->assertOk()->assertJsonPath('results.0.status', 'applied');
        }

        $this->assertEqualsCanonicalizing(
            $tickets->modelKeys(),
            Passenger::query()->pluck('booking_ticket_id')->all(),
        );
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
