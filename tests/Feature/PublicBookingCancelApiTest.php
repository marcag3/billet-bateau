<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingCancellationNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Tests\TestCase;

class PublicBookingCancelApiTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{0: Booking, 1: string, 2: Trip, 3: TicketType}
     */
    private function createCancellableBooking(): array
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'cancel-me',
            'name' => 'Harbor Tours',
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill([
            'capacity' => 10,
            'name' => 'Sunset run',
            'description' => 'Evening cruise on the harbor.',
        ])->save();
        $type = TicketType::factory()->forProgram($program)->create([
            'title' => 'Adult',
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $plainToken = Str::random(64);
        $booking = Booking::query()->create([
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'cancel_token_hash' => hash('sha256', $plainToken),
        ]);

        BookingTicket::query()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $type->getKey(),
            'name' => 'Alex River',
            'email' => 'alex@example.com',
            'country' => 'CA',
            'custom_fields' => [],
        ]);

        return [$booking, $plainToken, $trip, $type];
    }

    public function test_guest_can_preview_and_cancel_booking_via_token(): void
    {
        Notification::fake();

        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'cancel-flow',
            'name' => 'Harbor Tours',
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill([
            'capacity' => 10,
            'name' => 'Sunset run',
            'description' => 'Evening cruise on the harbor.',
        ])->save();
        $type = TicketType::factory()->forProgram($program)->create([
            'title' => 'Adult',
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $this->postJson('/api/public/programs/cancel-flow/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 2],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
        ])->assertCreated()
            ->assertJsonPath('data.total_tickets', 2);

        $booking = Booking::query()->sole();
        // The link to cancel is only in the emails of a confirmed booking.
        $booking->update(['confirmation_expires_at' => null]);
        $bookingId = (string) $booking->getKey();
        $plainToken = $booking->plainCancelToken();
        $this->assertNotNull($plainToken);

        $this->getJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertJsonPath('valid', true)
            ->assertJsonPath('data.program_name', 'Harbor Tours')
            ->assertJsonPath('data.product_name', 'Sunset run')
            ->assertJsonPath('data.product_description', 'Evening cruise on the harbor.')
            ->assertJsonPath('data.product_banner_url', null)
            ->assertJsonPath('data.boat_type_banner_url', null)
            ->assertJsonPath('data.contact_name', 'Alex River')
            ->assertJsonPath('data.timezone', 'America/Toronto');

        $this->postJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertJsonPath('data.program_name', 'Harbor Tours')
            ->assertJsonPath('data.program_slug', 'cancel-flow');

        Notification::assertSentOnDemand(
            BookingCancellationNotification::class,
            function (BookingCancellationNotification $notification, array $channels, object $notifiable): bool {
                return ($notifiable->routes['mail'] ?? null) === 'alex@example.com'
                    && $notification->booking->contact_email === 'alex@example.com';
            },
        );

        $this->assertSoftDeleted('bookings', [
            'id' => $bookingId,
            'cancelled_by' => BookingCancelledBy::Customer->value,
        ]);
        $this->assertSame(2, BookingTicket::query()->where('booking_id', $bookingId)->count());

        $this->getJson('/api/public/programs/cancel-flow/booking-options')
            ->assertOk()
            ->assertJsonPath('data.trips.0.remaining_capacity', 10);
    }

    public function test_cancelled_booking_of_an_archived_program_names_no_page_to_open(): void
    {
        Notification::fake();
        [$booking, $plainToken] = $this->createCancellableBooking();
        $booking->program->update(['is_active' => false]);

        $this->postJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertJsonPath('data.program_slug', null);
    }

    public function test_cancel_preview_returns_invalid_for_unknown_token(): void
    {
        $token = Str::random(64);

        $this->getJson('/api/public/bookings/cancel/'.$token)
            ->assertOk()
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', 'invalid');
    }

    public function test_cancel_post_returns_validation_error_for_unknown_token(): void
    {
        $token = Str::random(64);

        $this->postJson('/api/public/bookings/cancel/'.$token)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['token']);
    }

    public function test_cancellation_notification_mail_renders_in_english(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'name' => 'Harbor Tours',
            'email_signature' => 'The Dock Team',
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $type = TicketType::factory()->forProgram($program)->create(['title' => 'Adult']);

        $booking = Booking::query()->create([
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
        ]);

        BookingTicket::query()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $type->getKey(),
            'name' => 'Alex River',
            'email' => 'alex@example.com',
            'country' => 'CA',
            'custom_fields' => [],
        ]);

        $mail = $this->toMail((new BookingCancellationNotification($booking))->locale('en'));

        $this->assertStringContainsString('Cancellation confirmed — Harbor Tours', (string) $mail->subject);
        $this->assertTrue(
            collect($mail->introLines)->contains(
                static fn (string $line): bool => str_contains($line, 'has been cancelled'),
            ),
        );
        $this->assertStringContainsString('Regards', (string) $mail->salutation);
        $this->assertStringContainsString('The Dock Team', (string) $mail->salutation);
        $this->assertStringNotContainsString('Harbor Tours', (string) $mail->salutation);
    }

    public function test_cancel_is_blocked_after_trip_departure(): void
    {
        [$booking, $plainToken, $trip] = $this->createCancellableBooking();
        unset($booking);

        $trip->forceFill(['scheduled_departure_at' => now()->subHour()])->save();

        $this->getJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', 'past_departure');

        $this->postJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['token']);
    }

    public function test_cancel_is_blocked_once_someone_boarded(): void
    {
        [$booking, $plainToken, $trip] = $this->createCancellableBooking();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Draft,
        ]);

        Passenger::factory()->forVoyage($voyage)->create(['booking_id' => $booking->getKey()]);

        $this->getJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', 'checked_in');

        $this->postJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['token']);
    }

    public function test_cancel_is_blocked_when_voyage_has_started(): void
    {
        [, $plainToken, $trip] = $this->createCancellableBooking();

        Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);

        $this->getJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', 'voyage_started');

        $this->postJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['token']);
    }

    public function test_cancel_is_blocked_once_a_seat_was_given_away(): void
    {
        [$booking, $plainToken] = $this->createCancellableBooking();
        $booking->bookingTickets()->update(['released_at' => now()]);

        $this->getJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', 'seat_released');

        $this->postJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['token']);
        $this->assertNotSoftDeleted($booking);
    }

    public function test_a_cancellation_sent_again_gets_the_same_answer_and_no_other_email(): void
    {
        Notification::fake();
        [, $plainToken] = $this->createCancellableBooking();
        $first = $this->postJson('/api/public/bookings/cancel/'.$plainToken)->assertOk();

        $this->getJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', 'already_cancelled');
        $this->postJson('/api/public/bookings/cancel/'.$plainToken)
            ->assertOk()
            ->assertExactJson($first->json());

        Notification::assertSentOnDemandTimes(BookingCancellationNotification::class, 1);
    }

    public function test_a_booking_that_staff_cancelled_stays_cancelled_by_staff(): void
    {
        [$booking, $plainToken] = $this->createCancellableBooking();
        $booking->forceFill(['cancelled_by' => BookingCancelledBy::Staff, 'deleted_at' => now()])->save();

        $this->postJson('/api/public/bookings/cancel/'.$plainToken)->assertOk();

        $this->assertSame(BookingCancelledBy::Staff, $booking->fresh()->cancelled_by);
    }
}
