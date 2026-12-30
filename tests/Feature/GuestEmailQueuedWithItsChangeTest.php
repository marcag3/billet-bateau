<?php

namespace Tests\Feature;

use App\Actions\CancelPublicBookingAction;
use App\Actions\ChangeCustomerBookingTripAction;
use App\Actions\PublicBookingHoldAction;
use App\Actions\ReduceCustomerBookingAction;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Queue\Events\JobQueueing;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

/**
 * The queue is a table: a server that stops keeps both the change and its email, or neither, and the guest tries again.
 */
class GuestEmailQueuedWithItsChangeTest extends TestCase
{
    use RefreshDatabase;

    private const string TOKEN = 'a-secret-that-the-device-of-the-guest-drew-for-its-request-000000';

    private Program $program;

    private Trip $trip;

    private TicketType $ticketType;

    protected function setUp(): void
    {
        parent::setUp();

        config(['queue.default' => 'database']);
        $this->freezeSecond();
        $this->program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'lake-tours']);
        $this->trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $this->trip->product->forceFill(['capacity' => 4])->save();
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create(['min_per_purchase' => 1, 'max_per_purchase' => 10]);
    }

    /**
     * @param  callable(self): (callable(): mixed)  $prepare  Gives the change.
     */
    #[DataProvider('changes')]
    public function test_a_change_whose_email_cannot_be_queued_is_not_made_either(callable $prepare, int $emails = 1): void
    {
        $change = $prepare($this);
        $before = $this->savedState();
        $isStopped = true;
        Event::listen(JobQueueing::class, static function () use (&$isStopped): void {
            if ($isStopped) {
                throw new RuntimeException('Server stopped.');
            }
        });

        $this->assertThrows($change, RuntimeException::class, 'Server stopped.');
        $this->assertSame($before, $this->savedState());
        $this->assertDatabaseEmpty('jobs');

        $isStopped = false;
        $this->travel(2)->minutes(); // Two emails to the same booking are a minute apart.
        $change();
        $this->assertNotSame($before, $this->savedState());
        $this->assertDatabaseCount('jobs', $emails);
    }

    /**
     * @return array<string, array{0: callable(self): (callable(): mixed), 1?: int}>
     */
    public static function changes(): array
    {
        return [
            'books' => [static fn (self $test) => static fn () => $test->book()],
            'books, signed in' => [static function (self $test): callable {
                $customer = Customer::factory()->create(['email' => 'alex@example.com']);
                Booking::factory()->forTrip($test->trip)->create(['contact_email' => 'alex@example.com', 'customer_id' => $customer->getKey()]);

                Auth::guard('customer')->login($customer);

                return static fn () => $test->book();
            }],
            'cancels' => [static function (self $test): callable {
                $booking = Booking::factory()->forTrip($test->trip)->create(['contact_email' => 'alex@example.com']);

                return static fn () => app(CancelPublicBookingAction::class)->cancelBooking($booking->fresh(), 'booking');
            }],
            'chooses another trip' => [static function (self $test): callable {
                $booking = $test->bookingWithTickets(1);
                $other = Trip::factory()->forProgram($test->program)->create(['scheduled_departure_at' => now()->addWeeks(2)]);
                $other->product->forceFill(['capacity' => 4])->save();

                return static fn () => app(ChangeCustomerBookingTripAction::class)->handle($booking->fresh(), $other->getKey());
            }],
            'gives up a seat' => [static function (self $test): callable {
                $booking = $test->bookingWithTickets(2);

                return static fn () => app(ReduceCustomerBookingAction::class)->handle($booking->fresh(), [$test->ticketType->getKey() => 1]);
            }],
            'is reminded of the departure' => [static function (self $test): callable {
                $test->trip->update(['scheduled_departure_at' => now()->addHours(40)]);
                $test->bookingWithTickets(1);

                return static fn () => Artisan::call('bookings:send-departure-reminders');
            }],
            'staff ask for another address for their account' => [static function (self $test): callable {
                $staff = User::factory()->create();

                return static fn () => $test->withoutExceptionHandling()->actingAs($staff)
                    ->putJson('/api/auth/profile', ['name' => $staff->name, 'email' => 'jane@example.com', 'current_password' => 'password'])->assertOk();
            }, 2], // To the new address, and to the present one.
            'corrects their address' => [static function (self $test): callable {
                $test->onHold();

                return static fn () => app(PublicBookingHoldAction::class)->correctEmail(self::TOKEN, 'alix@example.com');
            }],
            'corrects their address, signed in' => [static function (self $test): callable {
                $test->onHold();
                $customer = Customer::factory()->create(['email' => 'alix@example.com']);
                Booking::factory()->forTrip($test->trip)->create(['contact_email' => 'alix@example.com', 'customer_id' => $customer->getKey()]);

                return static fn () => app(PublicBookingHoldAction::class)->correctEmail(self::TOKEN, 'alix@example.com', $customer);
            }],
        ];
    }

    private function savedState(): string
    {
        return collect(['bookings', 'booking_tickets', 'users'])->map(static fn (string $table) => DB::table($table)->orderBy('id')->get())->toJson();
    }

    private function bookingWithTickets(int $tickets): Booking
    {
        $booking = Booking::factory()->forTrip($this->trip)->create(['contact_email' => 'alex@example.com', 'created_at' => now()->subWeek()]);
        BookingTicket::factory()->count($tickets)->create(['booking_id' => $booking->getKey(), 'ticket_type_id' => $this->ticketType->getKey()]);

        return $booking;
    }

    private function onHold(): void
    {
        Booking::factory()->forTrip($this->trip)->create([
            'contact_email' => 'alex@example.com',
            'confirmation_expires_at' => now()->addMinutes(10),
            'guest_token_hash' => Booking::hashGuestToken(self::TOKEN),
        ]);
    }

    private function book(): void
    {
        $this->withoutExceptionHandling()->postJson('/api/public/programs/lake-tours/bookings', [
            'trip_id' => $this->trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => 1],
            'contact_name' => 'Alex Roy',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
            'locale' => 'fr',
            'guest_token' => str_pad(preg_replace('/[^a-z0-9]/', '', self::TOKEN), 64, '0'),
        ])->assertCreated();
    }
}
