<?php

namespace Tests\Feature;

use App\Actions\CreatePublicBookingAction;
use App\Actions\UseCustomerLinkAction;
use App\Data\Programs\PublicBookingStoreData;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CustomerLink;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Support\Trips\TripSeatOccupancy;
use Closure;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\Concurrency;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use LogicException;
use Tests\TestCase;

/**
 * Runs the requests in separate PHP processes, each with its own database connection. The data has to
 * be committed for them to see it, hence the truncation instead of a transaction.
 */
class CustomerLinkConcurrencyTest extends TestCase
{
    use DatabaseTruncation;

    private Program $program;

    private TicketType $ticketType;

    protected function setUp(): void
    {
        parent::setUp();

        $this->program = Program::factory()->withOwner(User::factory()->create())->create();
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);
    }

    protected function tearDown(): void
    {
        $this->truncateTablesForAllConnections();

        parent::tearDown();
    }

    public function test_simultaneous_confirmations_never_overbook(): void
    {
        $trip = $this->tripWithCapacity(2);
        // The second booking took the seats of the first one, which had expired.
        $expired = $this->linkToBooking($trip, 'late@example.com', now()->subMinute());
        $pending = $this->linkToBooking($trip, 'alex@example.com', now()->addMinutes(10));

        $confirmed = $this->race([
            self::useLink($expired),
            self::useLink($pending),
            self::useLink($pending),
            self::useLink($pending),
        ]);

        $this->assertFalse($confirmed[0]);
        $this->assertCount(1, array_filter($confirmed));
        $this->assertDatabaseCount('customers', 1);
        $this->assertSame(1, Booking::query()->whereNull('confirmation_expires_at')->count());
        $this->assertSame(2, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    public function test_simultaneous_bookings_respect_the_capacity(): void
    {
        $trip = $this->tripWithCapacity(1);

        $booked = $this->race(array_map(
            fn (int $guest): Closure => $this->book($trip, "guest{$guest}@example.com"),
            range(1, 4),
        ));

        $this->assertCount(1, array_filter($booked));
        $this->assertSame(1, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    public function test_simultaneous_bookings_of_a_guest_respect_their_limit(): void
    {
        $booked = $this->race(array_map(
            fn (): Closure => $this->book($this->tripWithCapacity(5), 'alex@example.com'),
            range(1, 4),
        ));

        $this->assertCount(2, array_filter($booked));
    }

    /**
     * Whether each task went through, rather than being refused by the validation.
     *
     * @param  list<Closure(): mixed>  $tasks
     * @return list<bool>
     */
    private function race(array $tasks): array
    {
        $database = DB::connection()->getDatabaseName();
        // The processes start at different speeds: they wait for each other.
        $startAt = microtime(true) + 1.5;

        $synchronized = [];
        foreach ($tasks as $task) {
            $synchronized[] = static function () use ($task, $database, $startAt): bool {
                if (DB::connection()->getDatabaseName() !== $database) {
                    throw new LogicException('Not on the test database.');
                }

                usleep((int) max(0, ($startAt - microtime(true)) * 1_000_000));

                try {
                    $task();

                    return true;
                } catch (ValidationException) {
                    return false;
                }
            };
        }

        return Concurrency::driver('process')->run($synchronized);
    }

    private static function useLink(string $token): Closure
    {
        return static fn () => app(UseCustomerLinkAction::class)->handle($token);
    }

    private function book(Trip $trip, string $email): Closure
    {
        $programId = $this->program->getKey();
        $payload = [
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => $email,
            'country' => 'CA',
        ];

        return static fn () => app(CreatePublicBookingAction::class)->handle(
            Program::query()->findOrFail($programId),
            PublicBookingStoreData::from($payload),
        );
    }

    private function tripWithCapacity(int $capacity): Trip
    {
        $trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => $capacity])->save();

        return $trip;
    }

    private function linkToBooking(Trip $trip, string $email, \DateTimeInterface $expiresAt): string
    {
        $booking = Booking::factory()->forTrip($trip)->create([
            'contact_email' => $email,
            'confirmation_expires_at' => $expiresAt,
        ]);
        BookingTicket::factory()->count(2)->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);

        return Str::after(CustomerLink::issueUrl($email, now()->addMinutes(10), $booking), '#');
    }
}
