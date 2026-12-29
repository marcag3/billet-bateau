<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\ConfirmBookingEmailNotification;
use App\Notifications\CustomerLoginLinkNotification;
use App\Support\Trips\TripSeatOccupancy;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class CustomerLinkApiTest extends TestCase
{
    use RefreshDatabase;

    private Program $program;

    private Trip $trip;

    private TicketType $ticketType;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->freezeSecond();

        $this->program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'lake-tours']);
        $this->trip = $this->tripWithCapacity(2);
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);
    }

    public function test_a_guest_confirms_their_booking_from_the_emailed_link(): void
    {
        $this->book(['contact_email' => 'Alex@Example.com', 'locale' => 'fr'])
            ->assertCreated()
            ->assertJsonPath('data.confirmation_expires_at', now()->addMinutes(30)->toIso8601String());
        $booking = Booking::query()->sole();
        $token = $this->emailedToken(ConfirmBookingEmailNotification::class);

        $this->assertTrue(now()->addMinutes(30)->equalTo($booking->confirmation_expires_at));
        $this->assertDatabaseEmpty('customers');
        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 0);

        $this->postJson('/api/customer/link/preview', ['token' => $token])
            ->assertOk()
            ->assertJsonPath('valid', true)
            ->assertJsonPath('data.booking.id', $booking->getKey());
        $this->assertFalse($booking->refresh()->isConfirmed());

        $this->useLink($token)
            ->assertOk()
            ->assertExactJson(['customer' => ['name' => 'Alex River', 'email' => 'alex@example.com']]);

        $customer = Customer::query()->sole();
        $booking->refresh();
        $this->assertTrue($booking->isConfirmed());
        $this->assertSame($customer->getKey(), $booking->customer_id);
        $this->assertSame('fr', $customer->locale);
        $this->assertTrue(Auth::guard('customer')->user()?->is($customer));
        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 1);
    }

    public function test_a_link_works_only_once(): void
    {
        $this->book();
        $token = $this->emailedToken(ConfirmBookingEmailNotification::class);

        $this->useLink($token)->assertOk();
        Auth::guard('customer')->logout();

        $this->useLink($token)->assertUnprocessable();
        $this->assertFalse(Auth::guard('customer')->check());
        $this->postJson('/api/customer/link/preview', ['token' => $token])
            ->assertJsonPath('reason', 'already_confirmed');
        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 1);
    }

    public function test_an_expired_booking_frees_its_seats_and_its_link_cannot_overbook(): void
    {
        $this->book(quantity: 2)->assertCreated();
        $token = $this->emailedToken(ConfirmBookingEmailNotification::class);
        $this->book(['contact_email' => 'late@example.com'])->assertJsonValidationErrorFor('ticket_quantities');

        $this->travel(30)->minutes();
        $this->book(['contact_email' => 'late@example.com'], quantity: 2)->assertCreated();

        $this->postJson('/api/customer/link/preview', ['token' => $token])
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', 'booking_expired');
        $this->useLink($token)->assertJsonValidationErrorFor('token');

        $this->assertFalse(Auth::guard('customer')->check());
        $this->assertDatabaseEmpty('customers');
        $this->assertSame(2, TripSeatOccupancy::forTrip($this->trip->getKey()));
    }

    /**
     * @param  Closure(Booking): mixed  $change
     */
    #[DataProvider('changesThatDisableALink')]
    public function test_a_link_is_refused_when_the_booking_changed(Closure $change, string $reason): void
    {
        $this->book();
        $token = $this->emailedToken(ConfirmBookingEmailNotification::class);
        $change(Booking::query()->sole());

        $this->postJson('/api/customer/link/preview', ['token' => $token])->assertJsonPath('reason', $reason);
        $this->useLink($token)->assertUnprocessable();
        $this->assertFalse(Booking::withTrashed()->sole()->isConfirmed());
    }

    /**
     * @return array<string, array{Closure(Booking): mixed, string}>
     */
    public static function changesThatDisableALink(): array
    {
        return [
            'cancelled' => [static fn (Booking $booking) => $booking->delete(), 'invalid'],
            'other address' => [static fn (Booking $booking) => $booking->update(['contact_email' => 'other@example.com']), 'invalid'],
            'departed' => [static fn (Booking $booking) => Voyage::factory()->forTrip($booking->trip)->create([
                'status' => VoyageStatus::Underway,
            ]), 'departed'],
        ];
    }

    public function test_a_signed_in_customer_is_confirmed_right_away(): void
    {
        $customer = Customer::factory()->create(['email' => 'alex@example.com']);
        Auth::guard('customer')->login($customer);

        $this->book(['contact_email' => 'ALEX@example.com'])
            ->assertCreated()
            ->assertJsonPath('data.confirmation_expires_at', null);

        $this->assertSame($customer->getKey(), Booking::query()->sole()->customer_id);
        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 1);
        Notification::assertSentOnDemandTimes(ConfirmBookingEmailNotification::class, 0);
    }

    public function test_a_signed_in_customer_must_confirm_another_address(): void
    {
        Auth::guard('customer')->login(Customer::factory()->create(['email' => 'alex@example.com']));

        $this->book(['contact_email' => 'someone@example.com'])->assertCreated();

        $booking = Booking::query()->sole();
        $this->assertFalse($booking->isConfirmed());
        $this->assertNull($booking->customer_id);
    }

    public function test_a_hold_never_outlasts_the_departure(): void
    {
        $departure = now()->addMinutes(10);
        $this->trip->update(['scheduled_departure_at' => $departure]);

        $this->book()->assertCreated();

        $this->assertTrue($departure->equalTo(Booking::query()->sole()->confirmation_expires_at));
    }

    public function test_a_guest_has_at_most_two_active_bookings(): void
    {
        $this->trip->product->forceFill(['capacity' => 50])->save();
        $email = ['contact_email' => 'alex@example.com'];
        // None of these count: departed, cancelled, never confirmed.
        $departed = $this->tripWithCapacity(5);
        $departed->update(['scheduled_departure_at' => now()->subHour()]);
        Booking::factory()->forTrip($departed)->create($email);
        Booking::factory()->forTrip($this->trip)->create($email)->delete();
        Booking::factory()->forTrip($this->trip)->create([...$email, 'confirmation_expires_at' => now()]);

        $this->book($email)->assertCreated();
        Booking::factory()->forTrip($this->tripWithCapacity(5))->create($email);

        $this->book(['contact_email' => 'ALEX@example.com', 'locale' => 'fr'])
            ->assertJsonValidationErrors(['contact_email' => 'Cette adresse courriel a déjà 2 réservations à venir']);
        $this->book(['contact_email' => 'someone@example.com'])->assertCreated();
    }

    public function test_a_customer_signs_in_again_from_an_emailed_link(): void
    {
        $customer = Customer::factory()->create(['email' => 'alex@example.com']);

        $this->postJson('/api/customer/link', ['email' => 'Alex@example.com'])->assertNoContent();
        $token = $this->emailedToken(CustomerLoginLinkNotification::class);
        $sessionId = session()->getId();

        $this->useLink($token)->assertOk()->assertJsonPath('customer.email', 'alex@example.com');
        $this->assertTrue(Auth::guard('customer')->user()?->is($customer));
        $this->assertNotSame($sessionId, session()->getId());

        $this->useLink($token)->assertUnprocessable();
    }

    public function test_a_sign_in_link_expires(): void
    {
        Customer::factory()->create(['email' => 'alex@example.com']);
        $this->postJson('/api/customer/link', ['email' => 'alex@example.com']);
        $token = $this->emailedToken(CustomerLoginLinkNotification::class);

        $this->travel(31)->minutes();

        $this->postJson('/api/customer/link/preview', ['token' => $token])->assertJsonPath('reason', 'expired');
        $this->useLink($token)->assertUnprocessable();
        $this->assertFalse(Auth::guard('customer')->check());
    }

    public function test_requesting_a_link_does_not_reveal_whether_the_account_exists(): void
    {
        Customer::factory()->create(['email' => 'alex@example.com']);

        $known = $this->postJson('/api/customer/link', ['email' => 'alex@example.com']);
        $unknown = $this->postJson('/api/customer/link', ['email' => 'nobody@example.com']);

        $this->assertSame($known->status(), $unknown->status());
        $this->assertSame($known->content(), $unknown->content());
        Notification::assertCount(1);
    }

    public function test_a_guest_booked_by_staff_signs_in_and_changes_their_departure(): void
    {
        $booking = $this->bookingByStaff();
        $otherTrip = $this->tripWithCapacity(2);

        $this->postJson('/api/customer/link', ['email' => 'alex@example.com'])->assertNoContent();
        $token = $this->emailedToken(CustomerLoginLinkNotification::class);
        $this->postJson('/api/customer/link/preview', ['token' => $token])
            ->assertJsonPath('valid', true)
            ->assertJsonPath('data.email', 'alex@example.com');
        $this->assertDatabaseEmpty('customers');

        $this->useLink($token)
            ->assertOk()
            ->assertExactJson(['customer' => ['name' => 'Alex River', 'email' => 'alex@example.com']]);

        $customer = Customer::query()->sole();
        $this->assertSame('en', $customer->locale);
        $this->assertTrue(now()->equalTo($customer->email_verified_at));
        $this->getJson('/api/customer/bookings')->assertJsonPath('data.0.summary.id', $booking->getKey());
        $this->patchJson("/api/customer/bookings/{$booking->getKey()}/trip", ['trip_id' => $otherTrip->getKey()])->assertNoContent();
        $this->assertSame($otherTrip->getKey(), $booking->refresh()->trip_id);
    }

    /**
     * @param  Closure(Booking): mixed  $change
     */
    #[DataProvider('bookingsThatGiveNoAccount')]
    public function test_a_booking_that_is_not_confirmed_or_no_longer_theirs_gives_no_sign_in_link(Closure $change): void
    {
        $change($this->bookingByStaff());

        $this->postJson('/api/customer/link', ['email' => 'alex@example.com'])
            ->assertNoContent();

        Notification::assertNothingSent();
        $this->assertDatabaseEmpty('customer_links');
    }

    /**
     * @param  Closure(Booking): mixed  $change
     */
    #[DataProvider('bookingsThatGiveNoAccount')]
    public function test_a_sign_in_link_creates_no_account_once_the_booking_is_gone(Closure $change): void
    {
        $booking = $this->bookingByStaff();
        $this->postJson('/api/customer/link', ['email' => 'alex@example.com']);
        $token = $this->emailedToken(CustomerLoginLinkNotification::class);
        $change($booking);

        $this->postJson('/api/customer/link/preview', ['token' => $token])
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', 'invalid');
        $this->useLink($token)->assertJsonValidationErrorFor('token');

        $this->assertFalse(Auth::guard('customer')->check());
        $this->assertDatabaseEmpty('customers');
    }

    /**
     * @return array<string, array{Closure(Booking): mixed}>
     */
    public static function bookingsThatGiveNoAccount(): array
    {
        return [
            'on hold' => [static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => now()->addMinutes(10)])],
            'cancelled' => [static fn (Booking $booking) => $booking->delete()],
            'other address' => [static fn (Booking $booking) => $booking->update(['contact_email' => 'other@example.com'])],
        ];
    }

    public function test_link_requests_are_limited_per_address(): void
    {
        for ($attempt = 0; $attempt < 5; $attempt++) {
            $this->withServerVariables(['REMOTE_ADDR' => "10.0.0.{$attempt}"])
                ->postJson('/api/customer/link', ['email' => 'alex@example.com'])
                ->assertNoContent();
        }

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.9'])
            ->postJson('/api/customer/link', ['email' => 'ALEX@example.com'])
            ->assertTooManyRequests();
    }

    public function test_the_emailed_link_opens_after_many_public_calls_from_the_same_address(): void
    {
        $this->book();
        $token = $this->emailedToken(ConfirmBookingEmailNotification::class);

        for ($call = 0; $call < 40; $call++) {
            $this->getJson('/api/public/programs')->assertOk();
            $this->getJson('/api/customer/session')->assertOk();
        }

        $this->postJson('/api/customer/link/preview', ['token' => $token])
            ->assertOk()
            ->assertJsonPath('valid', true);
        $this->useLink($token)->assertOk();
    }

    public function test_opening_and_using_links_share_a_limit_of_sixty_a_minute(): void
    {
        for ($attempt = 0; $attempt < 30; $attempt++) {
            $this->postJson('/api/customer/link/preview', ['token' => Str::random(64)])->assertOk();
            $this->useLink(Str::random(64));
        }

        $this->postJson('/api/customer/link/preview', ['token' => Str::random(64)])->assertTooManyRequests();
        $this->useLink(Str::random(64))->assertTooManyRequests();
    }

    public function test_only_the_hash_of_a_token_is_stored(): void
    {
        $this->book();
        $token = $this->emailedToken(ConfirmBookingEmailNotification::class);

        $this->assertSame(hash('sha256', $token), CustomerLink::query()->sole()->token_hash);
    }

    public function test_old_links_are_pruned(): void
    {
        $this->book();
        $this->travel(8)->days();

        $this->artisan('model:prune', ['--model' => [CustomerLink::class]])->assertSuccessful();

        $this->assertDatabaseEmpty('customer_links');
    }

    private function bookingByStaff(): Booking
    {
        $booking = Booking::factory()->forTrip($this->trip)->create([
            'contact_name' => 'Alex River',
            'contact_email' => 'Alex@Example.com',
            'contact_locale' => 'en',
        ]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);

        return $booking;
    }

    private function tripWithCapacity(int $capacity): Trip
    {
        $trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => $capacity])->save();

        return $trip;
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function book(array $overrides = [], int $quantity = 1): TestResponse
    {
        return $this->postJson('/api/public/programs/lake-tours/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $this->trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => $quantity],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
            ...$overrides,
        ]);
    }

    private function useLink(string $token): TestResponse
    {
        return $this->postJson('/api/customer/link/use', ['token' => $token]);
    }

    /**
     * @param  class-string<ConfirmBookingEmailNotification|CustomerLoginLinkNotification>  $notificationClass
     */
    private function emailedToken(string $notificationClass): string
    {
        $url = '';
        Notification::assertSentOnDemand($notificationClass, function ($notification) use (&$url): bool {
            $url = $notification->url;

            return true;
        });
        $this->assertStringStartsWith(url('/customer/link').'#', $url);

        return Str::after($url, '#');
    }
}
