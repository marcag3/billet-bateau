<?php

namespace Tests\Feature;

use App\Actions\SendBookingEmailLinkAction;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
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
 * What a guest can do with a booking on hold, from the device that made it.
 */
class PublicBookingHoldApiTest extends TestCase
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
        $this->trip = $this->tripWithCapacity(4);
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);
    }

    public function test_only_the_device_that_booked_gets_the_secret(): void
    {
        $token = $this->book();
        $booking = Booking::query()->sole();

        $this->assertSame(64, strlen($token));
        $this->assertNotContains($token, $booking->getAttributes());
        $this->showHold($token)
            ->assertOk()
            ->assertJsonPath('data.id', $booking->getKey())
            ->assertJsonPath('data.guest_token', null)
            ->assertJsonPath('data.status', 'pending');

        foreach ([$booking->getKey(), $booking->guest_token_hash, Str::random(64)] as $guess) {
            $this->showHold($guess)->assertNotFound();
            $this->resend($guess)->assertNotFound();
            $this->correct($guess, 'thief@example.com')->assertNotFound();
        }
        $this->assertSame('alex@example.com', $booking->refresh()->contact_email);
        Notification::assertSentOnDemandTimes(ConfirmBookingEmailNotification::class, 1);
    }

    /**
     * @param  Closure(Booking): mixed  $change
     */
    #[DataProvider('endsOfAHold')]
    public function test_a_hold_that_ended_says_so_and_refuses_changes(Closure $change, string $status, string $refusal): void
    {
        $token = $this->book();
        $change(Booking::query()->sole());

        $this->showHold($token)->assertOk()->assertJsonPath('data.status', $status);
        $this->resend($token)->assertJsonValidationErrors(['booking' => $refusal]);
        $this->correct($token, 'alix@example.com')->assertJsonValidationErrors(['booking' => $refusal]);

        $this->assertSame('alex@example.com', Booking::withTrashed()->sole()->contact_email);
        Notification::assertSentOnDemandTimes(ConfirmBookingEmailNotification::class, 1);
    }

    /**
     * @return array<string, array{Closure(Booking): mixed, string, string}>
     */
    public static function endsOfAHold(): array
    {
        $voyage = static fn (Booking $booking, VoyageStatus $status): Voyage => Voyage::factory()
            ->forTrip($booking->trip)
            ->create(['status' => $status]);

        return [
            'confirmed' => [
                static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => null]),
                'confirmed',
                'Cette réservation est déjà confirmée.',
            ],
            'expired' => [
                static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => now()]),
                'expired',
                'Vos places ont été libérées',
            ],
            'cancelled by staff' => [
                static fn (Booking $booking) => $booking->delete(),
                'cancelled',
                'Cette réservation a été annulée',
            ],
            'cancelled with its trip' => [
                static function (Booking $booking) use ($voyage): void {
                    $booking->forceFill(['cancelled_by_voyage_id' => $voyage($booking, VoyageStatus::Cancelled)->getKey()])->save();
                    $booking->delete();
                },
                'trip_cancelled',
                'Cette sortie a été annulée',
            ],
            'departed early' => [
                static fn (Booking $booking) => $voyage($booking, VoyageStatus::Underway),
                'departed',
                'Cette sortie est déjà partie',
            ],
        ];
    }

    public function test_the_guest_gets_the_email_again_without_a_longer_hold(): void
    {
        $token = $this->book(['locale' => 'en']);
        $expiresAt = Booking::query()->sole()->confirmation_expires_at;
        $this->travel(2)->minutes();

        $this->resend($token)
            ->assertOk()
            ->assertJsonPath('data.contact_email', 'alex@example.com')
            ->assertJsonPath('data.confirmation_expires_at', $expiresAt->toIso8601String());

        $this->assertTrue($expiresAt->equalTo(Booking::query()->sole()->confirmation_expires_at));
        $emails = $this->confirmationEmails();
        $this->assertSame(['alex@example.com', 'alex@example.com'], array_column($emails, 'to'));
        $this->assertSame('en', $emails[1]['locale']);
    }

    public function test_every_email_works_until_the_booking_is_confirmed(): void
    {
        $token = $this->book();
        $this->resend($token)->assertOk();
        [$first, $second] = array_column($this->confirmationEmails(), 'token');

        $this->previewLink($first)->assertJsonPath('valid', true);
        $this->useLink($second)->assertOk();

        $this->previewLink($first)->assertJsonPath('reason', 'already_confirmed');
        $this->showHold($token)->assertJsonPath('data.status', 'confirmed');
    }

    public function test_the_guest_corrects_the_address_of_the_same_booking(): void
    {
        $token = $this->book(quantity: 3);
        $booking = Booking::query()->sole();
        $ticketIds = $booking->bookingTickets()->orderBy('id')->pluck('id')->all();
        // Staff gave this one to somebody else.
        BookingTicket::query()->whereKey($ticketIds[2])->update(['email' => 'friend@example.com']);

        $this->correct($token, ' Alix@Example.com ')
            ->assertOk()
            ->assertJsonPath('data.id', $booking->getKey())
            ->assertJsonPath('data.contact_email', 'Alix@Example.com')
            ->assertJsonPath('data.status', 'pending')
            ->assertJsonPath('data.confirmation_expires_at', $booking->confirmation_expires_at->toIso8601String());

        $this->assertSame('Alix@Example.com', Booking::query()->sole()->contact_email);
        $this->assertSame(
            array_combine($ticketIds, ['Alix@Example.com', 'Alix@Example.com', 'friend@example.com']),
            BookingTicket::query()->orderBy('id')->pluck('email', 'id')->all(),
        );
        $this->assertSame(3, TripSeatOccupancy::forTrip($this->trip->getKey()));

        [$old, $new] = $this->confirmationEmails();
        $this->assertSame('Alix@Example.com', $new['to']);
        $this->previewLink($old['token'])->assertJsonPath('reason', 'invalid');
        $this->useLink($old['token'])->assertUnprocessable();
        $this->useLink($new['token'])->assertOk()->assertJsonPath('customer.email', 'alix@example.com');
    }

    public function test_the_link_of_a_wrong_address_stays_dead_when_the_address_comes_back(): void
    {
        $token = $this->book();
        $this->correct($token, 'alix@example.com')->assertOk();
        $this->correct($token, 'alex@example.com')->assertOk();

        [$old, , $new] = $this->confirmationEmails();
        $this->previewLink($old['token'])->assertJsonPath('valid', false);
        $this->previewLink($new['token'])->assertJsonPath('valid', true);
    }

    public function test_correcting_to_the_same_address_sends_the_email_again(): void
    {
        $token = $this->book();

        $this->correct($token, 'ALEX@example.com')->assertOk();

        [$first, $second] = $this->confirmationEmails();
        $this->previewLink($first['token'])->assertJsonPath('valid', true);
        $this->previewLink($second['token'])->assertJsonPath('valid', true);
    }

    public function test_a_corrected_address_has_the_same_limit_of_bookings_as_a_new_booking(): void
    {
        $token = $this->book();
        Booking::factory()->count(2)->forTrip($this->tripWithCapacity(5))->create(['contact_email' => 'busy@example.com']);

        $this->correct($token, 'Busy@example.com')
            ->assertJsonValidationErrors(['contact_email' => 'Cette adresse courriel a déjà 2 réservations à venir']);

        $this->assertSame('alex@example.com', Booking::query()->whereNotNull('guest_token_hash')->sole()->contact_email);
        Notification::assertSentOnDemandTimes(ConfirmBookingEmailNotification::class, 1);
    }

    public function test_the_answer_does_not_tell_whether_the_address_has_an_account(): void
    {
        Customer::factory()->create(['email' => 'known@example.com']);
        $token = $this->book();

        $known = $this->correct($token, 'known@example.com')->assertOk();
        $unknown = $this->correct($token, 'other@example.com')->assertOk();

        $this->assertSame(
            str_replace('known@', 'other@', $known->content()),
            $unknown->content(),
        );
    }

    public function test_a_signed_in_customer_who_corrects_to_their_address_is_confirmed_right_away(): void
    {
        $customer = Customer::factory()->create(['email' => 'alix@example.com']);
        Auth::guard('customer')->login($customer);
        $token = $this->book();

        $this->correct($token, 'alix@example.com')->assertOk()->assertJsonPath('data.status', 'confirmed');

        $this->assertSame($customer->getKey(), Booking::query()->sole()->customer_id);
        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 1);
        Notification::assertSentOnDemandTimes(ConfirmBookingEmailNotification::class, 1);
    }

    public function test_an_invalid_address_is_refused_and_does_not_count(): void
    {
        $token = $this->book();

        for ($attempt = 0; $attempt < 6; $attempt++) {
            $this->correct($token, 'alix@')->assertJsonValidationErrorFor('contact_email');
        }

        $this->correct($token, 'alix@example.com')->assertOk();
    }

    public function test_the_guest_waits_between_two_emails_to_the_same_address(): void
    {
        $token = $this->book();
        $this->resend($token)->assertOk();
        $this->travel(20)->seconds();

        $this->resend($token)->assertJsonValidationErrors(['booking' => 'Attendez encore 40 secondes']);
        // The guest just saw the mistake in the address.
        $this->correct($token, 'alix@example.com')->assertOk();

        $this->travel(60)->seconds();
        $this->resend($token)->assertOk();
    }

    public function test_a_booking_sends_a_limited_number_of_emails(): void
    {
        $token = $this->book();

        foreach (range(1, 5) as $guest) {
            $this->correct($token, "guest{$guest}@example.com")->assertOk();
        }

        $this->correct($token, 'guest6@example.com')
            ->assertJsonValidationErrors(['booking' => 'Le maximum de courriels est atteint pour cette réservation']);
        $this->assertSame('guest5@example.com', Booking::query()->sole()->contact_email);
        Notification::assertSentOnDemandTimes(ConfirmBookingEmailNotification::class, 6);
    }

    public function test_nobody_can_flood_an_address_by_correcting_many_bookings_to_it(): void
    {
        config(['bookings.max_active_per_customer' => 100]);
        $this->trip->product->forceFill(['capacity' => 100])->save();

        foreach (range(1, 5) as $guest) {
            $this->fromIp("10.0.0.{$guest}");
            $this->correct($this->book(['contact_email' => "guest{$guest}@example.com"]), 'victim@example.com')->assertOk();
        }

        $this->fromIp('10.0.0.6');
        $token = $this->book(['contact_email' => 'guest6@example.com']);
        $this->correct($token, 'Victim@example.com')
            ->assertJsonValidationErrors(['contact_email' => 'Cette adresse a déjà reçu plusieurs courriels']);
        $this->correct($token, 'other@example.com')->assertOk();
    }

    public function test_requests_are_limited_per_ip_with_a_sentence(): void
    {
        for ($attempt = 0; $attempt < 10; $attempt++) {
            $this->resend(Str::random(64))->assertNotFound();
        }

        $this->resend(Str::random(64))
            ->assertTooManyRequests()
            ->assertJsonPath('message', 'Trop de demandes. Réessayez plus tard.');
    }

    public function test_an_email_still_in_the_queue_goes_to_the_corrected_address(): void
    {
        $token = $this->book();
        $queued = serialize(SendBookingEmailLinkAction::makeJob(Booking::query()->sole()));
        $this->assertStringNotContainsString($token, $queued);
        $this->correct($token, 'alix@example.com')->assertOk();

        app()->call([unserialize($queued), 'handle']);

        $this->assertSame(
            ['alex@example.com', 'alix@example.com', 'alix@example.com'],
            array_column($this->confirmationEmails(), 'to'),
        );
    }

    private function tripWithCapacity(int $capacity): Trip
    {
        $trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => $capacity])->save();

        return $trip;
    }

    /**
     * @param  array<string, mixed>  $overrides
     * @return string The secret of the device that booked.
     */
    private function book(array $overrides = [], int $quantity = 1): string
    {
        return (string) $this->postJson('/api/public/programs/lake-tours/bookings', [
            'trip_id' => $this->trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => $quantity],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
            ...$overrides,
        ])->assertCreated()->json('data.guest_token');
    }

    private function fromIp(string $ip): void
    {
        $this->withServerVariables(['REMOTE_ADDR' => $ip]);
    }

    private function showHold(string $token): TestResponse
    {
        return $this->postJson('/api/public/bookings/hold', ['token' => $token]);
    }

    private function resend(string $token): TestResponse
    {
        return $this->postJson('/api/public/bookings/hold/resend', ['token' => $token], ['Accept-Language' => 'fr']);
    }

    private function correct(string $token, string $email): TestResponse
    {
        return $this->postJson(
            '/api/public/bookings/hold/email',
            ['token' => $token, 'contact_email' => $email],
            ['Accept-Language' => 'fr'],
        );
    }

    private function previewLink(string $token): TestResponse
    {
        return $this->postJson('/api/customer/link/preview', ['token' => $token]);
    }

    private function useLink(string $token): TestResponse
    {
        return $this->postJson('/api/customer/link/use', ['token' => $token]);
    }

    /**
     * @return list<array{to: string, token: string, locale: string|null}> In the order they were sent.
     */
    private function confirmationEmails(): array
    {
        $emails = [];
        Notification::assertSentOnDemand(
            ConfirmBookingEmailNotification::class,
            function (ConfirmBookingEmailNotification $notification, array $channels, object $notifiable) use (&$emails): bool {
                $emails[] = [
                    'to' => $notifiable->routes['mail'],
                    'token' => Str::after($notification->url, '#'),
                    'locale' => $notification->locale,
                ];

                return true;
            },
        );

        return $emails;
    }
}
