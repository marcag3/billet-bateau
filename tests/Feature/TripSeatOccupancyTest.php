<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\Voyage;
use App\Support\Trips\TripSeatOccupancy;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TripSeatOccupancyTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @param  list<array<string, mixed>>  $bookings
     * @param  list<array<string, mixed>>  $passengers
     */
    #[DataProvider('casesSharedWithTheClient')]
    public function test_counts_the_same_seats_as_the_client(array $bookings, array $passengers, int $seats, string $now): void
    {
        $this->travelTo($now);
        $program = Program::factory()->create();
        $trip = Trip::factory()->forProgram($program)->create();
        $ticketType = TicketType::factory()->forProgram($program)->create();
        $voyages = [];
        $bookingIds = [];
        $ticketIds = [];

        foreach ($bookings as $booking) {
            $bookingIds[$booking['id']] = Booking::factory()->forTrip($trip)
                ->create(Arr::except($booking, ['id', 'tickets']))
                ->getKey();

            foreach ($booking['tickets'] as $ticket) {
                $ticketIds[$ticket['id']] = BookingTicket::factory()->create([
                    ...Arr::except($ticket, 'id'),
                    'booking_id' => $bookingIds[$booking['id']],
                    'ticket_type_id' => $ticketType->getKey(),
                ])->getKey();
            }
        }

        foreach ($passengers as $passenger) {
            $voyage = $voyages[$passenger['voyage_id'] ?? 'v1'] ??= Voyage::factory()->forTrip($trip)
                ->create(['status' => VoyageStatus::Ready]);
            Passenger::factory()->forVoyage($voyage)->create([
                'booking_id' => isset($passenger['booking_id']) ? $bookingIds[$passenger['booking_id']] : null,
                'booking_ticket_id' => isset($passenger['booking_ticket_id']) ? $ticketIds[$passenger['booking_ticket_id']] : null,
            ]);
        }

        $this->assertSame($seats, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    /**
     * @return array<string, array{bookings: list<array<string, mixed>>, passengers: list<array<string, mixed>>, seats: int, now: string}>
     */
    public static function casesSharedWithTheClient(): array
    {
        $json = file_get_contents(__DIR__.'/../Fixtures/seat-occupancy-cases.json');
        ['cases' => $cases, 'now' => $now] = json_decode((string) $json, true, flags: JSON_THROW_ON_ERROR);

        return array_map(
            static fn (array $case): array => [
                ...Arr::only($case, ['bookings', 'passengers', 'seats']),
                'now' => $now,
            ],
            array_column($cases, null, 'name'),
        );
    }
}
