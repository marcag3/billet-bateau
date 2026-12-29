<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Customer;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\ConfirmBookingEmailNotification;
use App\Support\Trips\TripSeatOccupancy;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * A guest who books again because the answer to their request was lost: the secret that their device drew names the
 * request, and one request makes one booking.
 */
class PublicBookingRetryTest extends TestCase
{
    use RefreshDatabase;

    private const int CAPACITY = 4;

    private Program $program;

    private Trip $trip;

    private TicketType $ticketType;

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->freezeSecond();

        $this->program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'lake-tours']);
        $this->trip = $this->trip();
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);
        $this->token = Str::random(64);
    }

    public function test_a_request_sent_again_gets_the_same_booking_and_no_other_email(): void
    {
        $first = $this->book()->assertCreated()
            ->assertJsonPath('data.was_already_made', false);

        $this->book()->assertOk()
            ->assertJsonPath('data', [...$first->json('data'), 'was_already_made' => true]);

        $booking = Booking::query()->sole();
        $this->assertNotContains($this->token, $booking->getAttributes());
        $this->assertSame(2, TripSeatOccupancy::forTrip($this->trip->getKey()));
        Notification::assertSentOnDemandTimes(ConfirmBookingEmailNotification::class, 1);
    }

    /**
     * @param  Closure(self): mixed  $change
     */
    #[DataProvider('refusalsOfANewBooking')]
    public function test_a_request_already_accepted_is_not_refused(Closure $change): void
    {
        $id = $this->book()->assertCreated()->json('data.id');
        $change($this);

        $this->book()->assertOk()->assertJsonPath('data.id', $id)->assertJsonPath('data.status', 'pending');
        $this->book(['guest_token' => Str::random(64)])->assertUnprocessable();
    }

    /**
     * @return array<string, array{Closure(self): mixed}>
     */
    public static function refusalsOfANewBooking(): array
    {
        return [
            'the guest has the maximum of bookings' => [static fn () => config(['bookings.max_active_per_customer' => 1])],
            'the first request took the last seats' => [
                static fn (self $test) => $test->trip->product->forceFill(['capacity' => 2])->save(),
            ],
            'staff opened the boarding' => [
                static fn (self $test) => Voyage::factory()->forTrip($test->trip)->create(['status' => VoyageStatus::Ready]),
            ],
        ];
    }

    public function test_what_the_guest_changed_meanwhile_does_not_make_another_booking(): void
    {
        $this->book()->assertCreated();

        $this->book([
            'trip_id' => $this->trip()->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => 3],
            'contact_email' => 'alix@example.com',
        ])
            ->assertOk()
            ->assertJsonPath('data.trip_id', $this->trip->getKey())
            ->assertJsonPath('data.total_tickets', 2)
            ->assertJsonPath('data.contact_email', 'alex@example.com');

        $this->assertDatabaseCount('bookings', 1);
        $this->postJson('/api/public/bookings/hold/email', ['token' => $this->token, 'contact_email' => 'alix@example.com'])
            ->assertOk()
            ->assertJsonPath('data.contact_email', 'alix@example.com');
    }

    /**
     * @param  Closure(Booking): mixed  $end
     */
    #[DataProvider('endsOfABooking')]
    public function test_a_booking_that_ended_meanwhile_says_so(Closure $end, string $status): void
    {
        $this->book()->assertCreated();
        $end(Booking::query()->sole());

        $this->book()->assertOk()->assertJsonPath('data.status', $status);

        $this->assertSame(1, Booking::withTrashed()->count());
        Notification::assertSentOnDemandTimes(ConfirmBookingEmailNotification::class, 1);
    }

    /**
     * @return array<string, array{Closure(Booking): mixed, string}>
     */
    public static function endsOfABooking(): array
    {
        return [
            'its hold expired' => [static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => now()]), 'expired'],
            'it was cancelled' => [static fn (Booking $booking) => $booking->delete(), 'cancelled'],
            'its trip was cancelled' => [
                static function (Booking $booking): void {
                    $voyage = Voyage::factory()->forTrip($booking->trip)->create(['status' => VoyageStatus::Cancelled]);
                    $booking->forceFill(['cancelled_by_voyage_id' => $voyage->getKey()])->save();
                    $booking->delete();
                },
                'trip_cancelled',
            ],
        ];
    }

    public function test_a_refused_request_leaves_nothing_behind(): void
    {
        $this->book(quantity: self::CAPACITY + 1)->assertUnprocessable();

        $this->book()->assertCreated()->assertJsonPath('data.was_already_made', false);
    }

    public function test_a_customer_confirmed_at_once_gets_one_confirmation(): void
    {
        Auth::guard('customer')->login(Customer::factory()->create(['email' => 'alex@example.com']));
        $this->book()->assertCreated()->assertJsonPath('data.status', 'confirmed');

        $this->book()->assertOk()->assertJsonPath('data.status', 'confirmed');

        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 1);
    }

    public function test_a_guest_who_signed_in_meanwhile_still_has_one_booking_to_confirm(): void
    {
        $this->book()->assertCreated();
        Auth::guard('customer')->login(Customer::factory()->create(['email' => 'alex@example.com']));

        $this->book()->assertOk()->assertJsonPath('data.status', 'pending');

        $this->assertDatabaseCount('bookings', 1);
    }

    public function test_a_request_with_another_secret_is_another_booking(): void
    {
        config(['bookings.max_active_per_customer' => 2]);
        $this->trip->product->forceFill(['capacity' => 4])->save();

        $this->book()->assertCreated();
        $this->book(['guest_token' => Str::random(64)])->assertCreated();

        $this->assertDatabaseCount('bookings', 2);
    }

    public function test_a_page_open_since_before_the_secret_is_told_to_reload(): void
    {
        $this->app->setLocale('fr');

        $this->withHeader('Accept-Language', 'fr')->book(['guest_token' => null, 'country' => null])
            ->assertUnprocessable()
            ->assertJsonPath('errors.guest_token.0', "Cette page n'est plus à jour. Rechargez-la et réessayez.")
            ->assertJsonPath('message', fn (string $message): bool => str_starts_with($message, "Cette page n'est plus à jour."));
    }

    #[DataProvider('secretsThatCanBeGuessed')]
    public function test_a_secret_that_can_be_guessed_is_refused(string $token): void
    {
        $this->book(['guest_token' => $token])->assertJsonValidationErrorFor('guest_token');
    }

    /**
     * @return array<string, array{string}>
     */
    public static function secretsThatCanBeGuessed(): array
    {
        return ['short' => ['1'], 'not drawn at random' => [str_repeat('-', 64)]];
    }

    private function trip(): Trip
    {
        $trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => self::CAPACITY])->save();

        return $trip;
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function book(array $overrides = [], int $quantity = 2): TestResponse
    {
        return $this->postJson('/api/public/programs/lake-tours/bookings', [
            'guest_token' => $this->token,
            'trip_id' => $this->trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => $quantity],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
            ...$overrides,
        ]);
    }
}
