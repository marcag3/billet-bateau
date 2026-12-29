<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\BoatType;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\ConfirmBookingEmailNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class PublicBookingApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_booking_options_returns_trips_and_ticket_types(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'lake-tours',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addDays(3),
        ]);
        $trip->product->forceFill(['capacity' => 20, 'name' => 'Lake run'])->save();

        $type = TicketType::factory()->forProgram($program)->create([
            'title' => 'Adult',
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $r = $this->getJson('/api/public/programs/lake-tours/booking-options');
        $r->assertOk();
        $r->assertJsonPath('data.trips.0.id', $trip->getKey());
        $r->assertJsonPath('data.trips.0.capacity', 20);
        $r->assertJsonPath('data.trips.0.remaining_capacity', 20);
        $r->assertJsonPath('data.trips.0.product_name', 'Lake run');
        $r->assertJsonPath('data.trips.0.product_banner_url', null);
        $r->assertJsonPath('data.trips.0.boat_type_banner_url', null);
        $r->assertJsonPath('data.ticket_types.0.id', $type->getKey());
        $r->assertJsonPath('data.ticket_types.0.title', 'Adult');
        $r->assertJsonPath('data.ticket_types.0.depends_on_ticket_type_id', null);
        $r->assertJsonPath('data.ticket_types.0.max_per_reference_ticket', null);
    }

    public function test_booking_options_includes_product_banner_url_when_set(): void
    {
        config(['media.public_base_url' => 'https://cdn.example']);

        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'banner-prog',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addDays(2),
        ]);

        $key = 'uploads/'.Str::ulid().'.png';
        $trip->product->forceFill([
            'name' => 'Photo tour',
            'banner_object_key' => $key,
            'banner_mime_type' => 'image/png',
            'banner_size_bytes' => 10,
            'banner_uploaded_at' => now(),
        ])->save();

        $this->getJson('/api/public/programs/banner-prog/booking-options')
            ->assertOk()
            ->assertJsonPath('data.trips.0.product_banner_url', 'https://cdn.example/'.$key);
    }

    public function test_booking_options_includes_only_the_displayed_boat_type_and_route_details(): void
    {
        config(['media.public_base_url' => 'https://cdn.example']);

        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'route-prog',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addDays(2),
        ]);

        $boatType = BoatType::factory()->create([
            'program_id' => $program->getKey(),
            'name' => 'Open deck',
            'banner_object_key' => 'uploads/boat-banner.png',
        ]);
        $waterRoute = WaterRoute::factory()->create([
            'program_id' => $program->getKey(),
            'name' => 'River Loop',
            'duration_minutes' => 60,
            'preparation_minutes' => 15,
        ]);

        $trip->product->forceFill([
            'boat_type_id' => $boatType->getKey(),
            'water_route_id' => $waterRoute->getKey(),
        ])->save();

        $response = $this->getJson('/api/public/programs/route-prog/booking-options')
            ->assertOk()
            ->assertJsonPath('data.trips.0.boat_type_banner_url', 'https://cdn.example/uploads/boat-banner.png')
            ->assertJsonPath('data.trips.0.water_route_name', 'River Loop')
            ->assertJsonPath('data.trips.0.water_route_duration_minutes', 60)
            ->assertJsonMissingPath('data.trips.0.boat_type_id')
            ->assertJsonMissingPath('data.trips.0.boat_type_name')
            ->assertJsonMissingPath('data.trips.0.water_route_id')
            ->assertJsonMissingPath('data.trips.0.water_route_trace_geojson');

        $this->assertStringNotContainsString('preparation', $response->getContent());
    }

    public function test_booking_options_excludes_past_trips(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'past-only',
        ]);

        Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->subDay(),
        ]);

        $this->getJson('/api/public/programs/past-only/booking-options')
            ->assertOk()
            ->assertJsonCount(0, 'data.trips');
    }

    public function test_booking_options_excludes_trips_with_boarding_started(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'boarding-started',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addDay(),
        ]);

        Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);

        $this->getJson('/api/public/programs/boarding-started/booking-options')
            ->assertOk()
            ->assertJsonCount(0, 'data.trips');
    }

    public function test_booking_options_excludes_ended_trips(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'ended-trip',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addDay(),
        ]);

        Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Completed,
        ]);

        $this->getJson('/api/public/programs/ended-trip/booking-options')
            ->assertOk()
            ->assertJsonCount(0, 'data.trips');
    }

    public function test_booking_options_includes_trips_with_draft_voyage_only(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'draft-voyage',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addDay(),
        ]);

        Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Draft,
        ]);

        $this->getJson('/api/public/programs/draft-voyage/booking-options')
            ->assertOk()
            ->assertJsonPath('data.trips.0.id', $trip->getKey());
    }

    public function test_store_rejects_trip_with_boarding_started(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'boarding-store']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();

        Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);

        $type = TicketType::factory()->forProgram($program)->create();

        $this->postJson('/api/public/programs/boarding-store/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertUnprocessable()->assertJsonValidationErrors(['trip_id']);
    }

    public function test_booking_options_returns_404_for_inactive_program(): void
    {
        $u = User::factory()->create();
        Program::factory()->withOwner($u)->create([
            'is_active' => false,
            'slug' => 'inactive-prog',
        ]);

        $this->getJson('/api/public/programs/inactive-prog/booking-options')
            ->assertNotFound();
    }

    public function test_booking_options_returns_404_for_past_end_date_program(): void
    {
        $u = User::factory()->create();
        Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'past-season',
            'start_date' => now()->subMonths(6)->toDateString(),
            'end_date' => now()->subWeek()->toDateString(),
        ]);

        $this->getJson('/api/public/programs/past-season/booking-options')
            ->assertNotFound();
    }

    public function test_store_returns_404_for_inactive_program(): void
    {
        $u = User::factory()->create();
        Program::factory()->withOwner($u)->create([
            'is_active' => false,
            'slug' => 'inactive-store',
        ]);

        $this->postJson('/api/public/programs/inactive-store/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => (string) Str::ulid(),
            'ticket_quantities' => [],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertNotFound();
    }

    public function test_store_returns_404_for_past_end_date_program(): void
    {
        $u = User::factory()->create();
        Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'past-store',
            'start_date' => now()->subMonths(6)->toDateString(),
            'end_date' => now()->subWeek()->toDateString(),
        ]);

        $this->postJson('/api/public/programs/past-store/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => (string) Str::ulid(),
            'ticket_quantities' => [],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertNotFound();
    }

    /**
     * @param  array<string, mixed>  $closed
     */
    #[TestWith([['is_active' => false]], 'turned off')]
    #[TestWith([['start_date' => '2025-05-01', 'end_date' => '2025-09-30']], 'ended')]
    public function test_store_answers_for_a_closed_program_like_for_one_that_does_not_exist(array $closed): void
    {
        $program = Program::factory()->create($closed);

        $refused = $this->postJson("/api/public/programs/{$program->slug}/bookings")->assertNotFound();
        $missing = $this->postJson('/api/public/programs/no-such-program/bookings')->assertNotFound();

        $this->assertSame($missing->json('message'), $refused->json('message'));
    }

    public function test_store_creates_booking_and_booking_tickets(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'book-me',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();

        $type = TicketType::factory()->forProgram($program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $payload = [
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [
                (string) $type->getKey() => 2,
            ],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
        ];

        $r = $this->postJson('/api/public/programs/book-me/bookings', ['guest_token' => Str::random(64), ...$payload]);
        $r->assertCreated();
        $r->assertJsonPath('data.total_tickets', 2);
        $r->assertJsonPath('data.contact_email', 'alex@example.com');

        $bookingId = $r->json('data.id');
        $this->assertNotEmpty($bookingId);
        $this->assertDatabaseHas('bookings', [
            'id' => $bookingId,
            'trip_id' => $trip->getKey(),
            'contact_email' => 'alex@example.com',
        ]);
        $this->assertSame(2, BookingTicket::query()->where('booking_id', $bookingId)->count());
        $this->assertSame(
            2,
            BookingTicket::query()->where('booking_id', $bookingId)->where('country', 'CA')->count(),
        );
    }

    public function test_store_returns_what_the_guest_needs_to_come_and_pay(): void
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create([
            'slug' => 'book-me',
            'name' => 'Harbor Tours',
            'line_1' => '12 rue du Quai',
            'line_2' => null,
            'city' => 'Québec',
            'postal_code' => null,
            'country' => null,
            'timezone' => 'America/Toronto',
            'email_signature' => 'Private line 418 555-0199',
        ]);
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeek()->startOfSecond()]);
        $trip->product->forceFill(['capacity' => 10, 'name' => 'Sunset run'])->save();
        $types = TicketType::factory()->forProgram($program);
        $adult = $types->create(['title' => 'Adult', 'price_cents' => 2500, 'max_per_purchase' => 10]);
        $child = $types->create(['title' => 'Child', 'price_cents' => 1000, 'max_per_purchase' => 10]);
        $types->create(['title' => 'Senior']);

        $response = $this->postJson('/api/public/programs/book-me/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [$adult->getKey() => 2, $child->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
        ])->assertCreated();

        $response
            ->assertJsonPath('data.summary.product_name', 'Sunset run')
            ->assertJsonPath('data.summary.departure_at', $trip->scheduled_departure_at->toIso8601String())
            ->assertJsonPath('data.summary.timezone', 'America/Toronto')
            ->assertJsonPath('data.summary.address', '12 rue du Quai, Québec')
            ->assertJsonPath('data.summary.map_url', 'https://www.google.com/maps/search/?api=1&query=12%20rue%20du%20Quai%2C%20Qu%C3%A9bec')
            ->assertJsonPath('data.total.price_cents', 6000);
        $this->assertStringNotContainsString('555-0199', $response->getContent());
        $this->assertStringNotContainsString((string) Booking::query()->sole()->plainCancelToken(), $response->getContent());
    }

    public function test_store_throttles_repeated_bookings_for_the_same_contact_email(): void
    {
        Notification::fake();
        config(['bookings.max_active_per_customer' => 100]);
        $program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'spam-me']);
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => 50])->save();
        $type = TicketType::factory()->forProgram($program)->create(['min_per_purchase' => 1, 'max_per_purchase' => 10]);

        $payload = [
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'Spam Target',
            'contact_email' => 'target@example.com',
            'country' => 'CA',
        ];

        for ($attempt = 0; $attempt < 5; $attempt++) {
            $this->postJson('/api/public/programs/spam-me/bookings', ['guest_token' => Str::random(64), ...$payload])->assertCreated();
        }

        $this->postJson('/api/public/programs/spam-me/bookings', [
            'guest_token' => Str::random(64),
            ...$payload,
            'contact_email' => 'TARGET@example.com',
        ])->assertTooManyRequests();

        $this->assertSame(5, Booking::query()->where('program_id', $program->getKey())->count());
    }

    public function test_store_accepts_explicit_empty_custom_answers_when_program_has_no_questions(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'empty-custom-answers',
            'booking_questions' => [],
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();

        $type = TicketType::factory()->forProgram($program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $this->postJson('/api/public/programs/empty-custom-answers/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
            'custom_answers' => [],
        ])->assertCreated();
    }

    public function test_store_asks_the_guest_to_confirm_their_email(): void
    {
        Notification::fake();

        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'notify-me',
            'name' => 'Harbor Tours',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10, 'name' => 'Sunset run'])->save();

        $type = TicketType::factory()->forProgram($program)->create([
            'title' => 'Adult',
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $this->postJson('/api/public/programs/notify-me/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 2],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
        ])->assertCreated();

        Notification::assertSentOnDemand(
            ConfirmBookingEmailNotification::class,
            function (ConfirmBookingEmailNotification $notification, array $channels, object $notifiable): bool {
                return ($notifiable->routes['mail'] ?? null) === 'alex@example.com'
                    && $notification->booking->contact_email === 'alex@example.com';
            },
        );

        Notification::assertCount(1);
    }

    public function test_store_persists_contact_locale_and_cancel_token(): void
    {
        Notification::fake();

        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'locale-store',
            'name' => 'Harbor Tours',
        ]);

        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();

        $type = TicketType::factory()->forProgram($program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $this->postJson('/api/public/programs/locale-store/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
            'locale' => 'fr',
        ])->assertCreated();

        $booking = Booking::query()->firstOrFail();

        $this->assertSame('fr', $booking->contact_locale);
        $this->assertNotNull($booking->cancel_token);
        $this->assertSame(hash('sha256', $booking->cancel_token), $booking->cancel_token_hash);
    }

    public function test_booking_confirmation_notification_mail_renders_with_ticket_summary(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'name' => 'Harbor Tours',
            'email_signature' => 'The Dock Team',
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill([
            'name' => 'Sunset run',
            'description' => 'Arrive 15 minutes before departure at the main dock.',
        ])->save();
        $type = TicketType::factory()->forProgram($program)->create(['title' => 'Adult']);

        $plainToken = Str::random(64);
        $booking = Booking::query()->create([
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'cancel_token' => $plainToken,
            'cancel_token_hash' => hash('sha256', $plainToken),
        ]);

        BookingTicket::query()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $type->getKey(),
            'name' => 'Alex River',
            'email' => 'alex@example.com',
            'country' => '',
            'custom_fields' => [],
        ]);

        $mail = $this->toMail((new BookingConfirmationNotification($booking))->locale('fr'));

        $this->assertStringContainsString('Harbor Tours', (string) $mail->subject);
        $this->assertTrue(
            collect($mail->introLines)->contains(
                static fn (string $line): bool => str_contains($line, '2 × Adult') || str_contains($line, 'Adult'),
            ),
        );
        $this->assertSame(
            [
                ['label' => 'Changer ou voir ma réservation', 'url' => url('/customer/bookings'), 'color' => 'primary'],
                ['label' => 'Annuler la réservation', 'url' => url('/bookings/cancel/'.$plainToken), 'color' => 'error'],
            ],
            $mail->viewData['actions'],
        );
        $this->assertTrue(
            collect($mail->introLines)->contains(
                static fn (string $line): bool => str_contains(html_entity_decode($line), 'Arrive 15 minutes before departure at the main dock.'),
            ),
        );
        $this->assertStringContainsString('Cordialement', (string) $mail->salutation);
        $this->assertStringContainsString('The Dock Team', (string) $mail->salutation);
        $this->assertStringNotContainsString('Regards', (string) $mail->salutation);
        $this->assertStringNotContainsString('Harbor Tours', (string) $mail->salutation);

        $this->assertCount(1, $mail->rawAttachments);
        $attachment = $mail->rawAttachments[0];
        $this->assertSame('reservation.ics', $attachment['name']);
        $this->assertStringStartsWith('text/calendar;', $attachment['options']['mime']);
        $ics = $attachment['data'];
        $this->assertStringContainsString('BEGIN:VCALENDAR', $ics);
        $this->assertStringContainsString('BEGIN:VEVENT', $ics);
        $this->assertStringContainsString((string) $booking->getKey(), $ics);
        $this->assertStringContainsString('Harbor Tours', $ics);
    }

    public function test_booking_confirmation_notification_mail_renders_in_english_when_locale_en(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'name' => 'Harbor Tours',
            'email_signature' => 'The Dock Team',
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $plainToken = Str::random(64);
        $booking = Booking::query()->create([
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'cancel_token' => $plainToken,
            'cancel_token_hash' => hash('sha256', $plainToken),
        ]);

        $mail = $this->toMail((new BookingConfirmationNotification($booking))->locale('en'));

        $this->assertStringContainsString('Booking confirmation', (string) $mail->subject);
        $this->assertStringContainsString('Hello Alex River', (string) $mail->greeting);
        $this->assertSame(['Change or view my booking', 'Cancel booking'], array_column($mail->viewData['actions'], 'label'));
        $this->assertStringContainsString('Regards', (string) $mail->salutation);
        $this->assertStringContainsString('The Dock Team', (string) $mail->salutation);
        $this->assertStringNotContainsString('Cordialement', (string) $mail->salutation);
        $this->assertStringNotContainsString('Harbor Tours', (string) $mail->salutation);
    }

    public function test_booking_confirmation_notification_mail_formats_departure_in_program_timezone(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'name' => 'Harbor Tours',
            'timezone' => 'America/Toronto',
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => '2026-06-15T18:00:00Z',
        ]);
        $booking = Booking::query()->create([
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
        ]);

        $mail = $this->toMail((new BookingConfirmationNotification($booking))->locale('en'));

        $this->assertTrue(
            collect($mail->introLines)->contains(
                static fn (string $line): bool => str_contains($line, '2:00 PM'),
            ),
        );
        $this->assertFalse(
            collect($mail->introLines)->contains(
                static fn (string $line): bool => str_contains($line, '6:00 PM'),
            ),
        );
        $this->assertTrue(
            collect($mail->introLines)->contains(
                static fn (string $line): bool => str_contains($line, 'Be at the dock no later than 5 minutes before departure.')
                    && str_contains($line, 'no later than 1:55 PM on Monday, June 15'),
            ),
        );
    }

    public function test_booking_confirmation_notification_mail_renders_in_french_when_locale_fr(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'name' => 'Croisières',
            'email_signature' => "L'équipe Croisières",
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $booking = Booking::query()->create([
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
        ]);

        $mail = $this->toMail((new BookingConfirmationNotification($booking))->locale('fr'));

        $this->assertStringContainsString('Confirmation de réservation', (string) $mail->subject);
        $this->assertStringContainsString('Bonjour Alex River', (string) $mail->greeting);
        $this->assertStringContainsString('Cordialement', (string) $mail->salutation);
        $this->assertStringContainsString("L'équipe Croisières", html_entity_decode((string) $mail->salutation, ENT_QUOTES));
        $this->assertStringNotContainsString('Regards', (string) $mail->salutation);
        $this->assertStringNotContainsString('Billet Bateau', (string) $mail->salutation);
    }

    public function test_store_does_not_send_notification_when_validation_fails(): void
    {
        Notification::fake();

        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'notify-fail']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create();

        $this->postJson('/api/public/programs/notify-fail/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 0],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertUnprocessable();

        Notification::assertNothingSent();
    }

    public function test_store_rejects_trip_from_other_program(): void
    {
        $u = User::factory()->create();
        $programA = Program::factory()->withOwner($u)->create(['slug' => 'prog-a']);
        $programB = Program::factory()->withOwner($u)->create(['slug' => 'prog-b']);

        $tripB = Trip::factory()->forProgram($programB)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $tripB->product->forceFill(['capacity' => 10])->save();

        $typeA = TicketType::factory()->forProgram($programA)->create();

        $this->postJson('/api/public/programs/prog-a/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $tripB->getKey(),
            'ticket_quantities' => [(string) $typeA->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertUnprocessable()->assertJsonValidationErrors(['trip_id']);
    }

    public function test_store_rejects_when_no_tickets_selected(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'zero']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create();

        $this->postJson('/api/public/programs/zero/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 0],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertUnprocessable()->assertJsonValidationErrors(['ticket_quantities']);
    }

    public function test_store_words_a_refusal_in_the_language_of_each_request(): void
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'langue']);
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $type = TicketType::factory()->forProgram($program)->create();
        $book = fn (string $language): TestResponse => $this->postJson('/api/public/programs/langue/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 0],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ], ['Accept-Language' => $language]);

        $book('fr')->assertJsonValidationErrors(['ticket_quantities' => 'Sélectionnez au moins un billet.']);
        $this->assertSame('en', $this->app->getLocale());

        $book('en')->assertJsonValidationErrors(['ticket_quantities' => 'Select at least one ticket.']);
    }

    public function test_store_words_the_request_limit_in_the_language_of_the_page(): void
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'limite']);
        $book = fn (): TestResponse => $this->postJson("/api/public/programs/{$program->slug}/bookings", [
            'guest_token' => Str::random(64),
            'contact_email' => 'a@example.com',
        ], ['Accept-Language' => 'fr']);

        for ($attempt = 0; $attempt < 5; $attempt++) {
            $book()->assertJsonValidationErrors(['contact_name' => 'Le champ nom du contact est obligatoire.']);
        }

        $book()->assertTooManyRequests()
            ->assertHeader('Retry-After')
            ->assertJsonPath('message', 'Trop de demandes. Réessayez plus tard.');
    }

    public function test_store_rejects_when_over_trip_capacity(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'full']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 2])->save();
        $type = TicketType::factory()->forProgram($program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $existing = Booking::factory()->forTrip($trip)->create();
        BookingTicket::factory()->create([
            'booking_id' => $existing->getKey(),
            'ticket_type_id' => $type->getKey(),
        ]);
        BookingTicket::factory()->create([
            'booking_id' => $existing->getKey(),
            'ticket_type_id' => $type->getKey(),
        ]);

        $this->postJson('/api/public/programs/full/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertUnprocessable()->assertJsonValidationErrors(['ticket_quantities']);
    }

    public function test_store_validates_contact_email(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'bad-mail']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create();

        $this->postJson('/api/public/programs/bad-mail/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'not-an-email',
            'country' => 'CA',
        ])->assertUnprocessable()->assertJsonValidationErrors(['contact_email']);
    }

    public function test_store_persists_optional_contact_phone(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'with-phone']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $this->postJson('/api/public/programs/with-phone/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'contact_phone' => '(514) 555-1234',
            'country' => 'CA',
        ])->assertCreated();

        $this->assertDatabaseHas('bookings', [
            'contact_email' => 'alex@example.com',
            'contact_phone' => '(514) 555-1234',
        ]);
    }

    public function test_store_accepts_missing_contact_phone(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'no-phone']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $this->postJson('/api/public/programs/no-phone/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
        ])->assertCreated();

        $this->assertDatabaseHas('bookings', [
            'contact_email' => 'alex@example.com',
            'contact_phone' => null,
        ]);
    }

    #[TestWith(['not-a-phone', false])]
    #[TestWith(['123', false])]
    #[TestWith(['555-1234', false])]
    #[TestWith(['22 12 34 56', false])]
    #[TestWith(['514 555-1234 poste 12', false])]
    #[TestWith(['+()- .', false])]
    #[TestWith(['514 555-1234', true])]
    #[TestWith(["06\u{00A0}12\u{00A0}34\u{00A0}56\u{00A0}78", true])]
    #[TestWith(["514\u{FEFF}555-1234", true])]
    #[TestWith(["514\u{FEFF}555", false])]
    #[TestWith(["\u{202A}+1 514 555-1234\u{202C}", true])]
    #[TestWith(["\u{202A}514 555\u{202C}", false])]
    #[TestWith(['+33 6 12 34 56 78', true])]
    #[TestWith(['+47 22 12 34 56', true])]
    #[TestWith(['(+298) 123456', true])]
    public function test_store_only_accepts_a_contact_phone_that_can_be_called(string $phone, bool $isAccepted): void
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'phone']);
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create(['min_per_purchase' => 1, 'max_per_purchase' => 10]);

        $response = $this->postJson('/api/public/programs/phone/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'contact_phone' => $phone,
            'country' => 'CA',
        ], ['Accept-Language' => 'fr']);

        if ($isAccepted) {
            $response->assertCreated();
        } else {
            $response->assertUnprocessable()->assertJsonValidationErrors([
                'contact_phone' => "Entrez 10 chiffres, ou + et l'indicatif du pays.",
            ]);
        }
    }

    #[TestWith(["O'Brien", true])]
    #[TestWith(['Jean-François', true])]
    #[TestWith(['Dr. A. Côté', true])]
    #[TestWith(['J.R. Smith', true])]
    #[TestWith(['St.Pierre', true])]
    #[TestWith(['M.Comeau', true])]
    #[TestWith(['李小龍', true])]
    #[TestWith(['Alex https://example.org', false])]
    #[TestWith(['Alex www.example.org', false])]
    #[TestWith(['Alex example.com', false])]
    #[TestWith(['Alex example.museum/a', false])]
    #[TestWith(['Alex EXAMPLE。COM', false])]
    #[TestWith(['alex@example.org', false])]
    public function test_store_only_accepts_a_contact_name_without_a_web_address(string $name, bool $isAccepted): void
    {
        $response = $this->bookAs($name, 'fr');

        if ($isAccepted) {
            $response->assertCreated();
            $this->assertDatabaseHas('bookings', ['contact_name' => $name]);
        } else {
            $response->assertUnprocessable()->assertJsonValidationErrors([
                'contact_name' => 'Entrez un nom sans adresse web ni courriel.',
            ]);
            $this->assertDatabaseCount('bookings', 0);
        }
    }

    public function test_store_limits_the_length_of_the_contact_name(): void
    {
        $this->bookAs(str_repeat('é', 81), 'en')->assertJsonValidationErrors('contact_name');
        $this->bookAs(str_repeat('é', 80), 'en')->assertCreated();
    }

    private function bookAs(string $name, string $language): TestResponse
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create();
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create(['min_per_purchase' => 1, 'max_per_purchase' => 10]);

        return $this->postJson("/api/public/programs/{$program->slug}/bookings", [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => $name,
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ], ['Accept-Language' => $language]);
    }

    public function test_booking_options_includes_program_booking_questions(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'slug' => 'questions-prog',
            'booking_questions' => [
                'First 3 characters of postal code',
            ],
        ]);

        Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addDays(2),
        ]);
        TicketType::factory()->forProgram($program)->create();

        $this->getJson('/api/public/programs/questions-prog/booking-options')
            ->assertOk()
            ->assertJsonPath('data.booking_questions.0', 'First 3 characters of postal code');
    }

    public function test_store_requires_answers_for_configured_booking_questions_and_persists_custom_fields(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'with-questions',
            'booking_questions' => [
                'First 3 characters of postal code',
            ],
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $this->postJson('/api/public/programs/with-questions/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
            'custom_answers' => [],
        ])->assertUnprocessable()->assertJsonValidationErrors(['custom_answers']);

        $response = $this->postJson('/api/public/programs/with-questions/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
            'custom_answers' => ['H2X'],
        ])->assertCreated();

        $bookingId = (string) $response->json('data.id');
        /** @var BookingTicket $ticket */
        $ticket = BookingTicket::query()->where('booking_id', $bookingId)->firstOrFail();
        $this->assertSame(
            ['First 3 characters of postal code' => 'H2X'],
            $ticket->custom_fields,
        );
    }

    public function test_store_rejects_dependent_tickets_without_reference_tickets(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'dep-no-ref']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();

        $adult = TicketType::factory()->forProgram($program)->create([
            'title' => 'Adult',
            'min_per_purchase' => 0,
        ]);
        $child = TicketType::factory()->forProgram($program)->create([
            'title' => 'Child',
            'min_per_purchase' => 0,
            'depends_on_ticket_type_id' => $adult->getKey(),
            'max_per_reference_ticket' => 2,
        ]);

        $this->postJson('/api/public/programs/dep-no-ref/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [
                (string) $adult->getKey() => 0,
                (string) $child->getKey() => 1,
            ],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertUnprocessable()->assertJsonValidationErrors(["ticket_quantities.{$child->getKey()}"]);
    }

    public function test_store_rejects_dependent_tickets_exceeding_max_per_reference(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'dep-over-max']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();

        $adult = TicketType::factory()->forProgram($program)->create([
            'title' => 'Adult',
            'min_per_purchase' => 0,
        ]);
        $child = TicketType::factory()->forProgram($program)->create([
            'title' => 'Child',
            'min_per_purchase' => 0,
            'depends_on_ticket_type_id' => $adult->getKey(),
            'max_per_reference_ticket' => 2,
        ]);

        $this->postJson('/api/public/programs/dep-over-max/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [
                (string) $adult->getKey() => 1,
                (string) $child->getKey() => 3,
            ],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertUnprocessable()->assertJsonValidationErrors(["ticket_quantities.{$child->getKey()}"]);
    }

    public function test_store_accepts_dependent_tickets_within_max_per_reference(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'dep-valid']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();

        $adult = TicketType::factory()->forProgram($program)->create([
            'title' => 'Adult',
            'min_per_purchase' => 0,
            'max_per_purchase' => 10,
        ]);
        $child = TicketType::factory()->forProgram($program)->create([
            'title' => 'Child',
            'min_per_purchase' => 0,
            'max_per_purchase' => 10,
            'depends_on_ticket_type_id' => $adult->getKey(),
            'max_per_reference_ticket' => 2,
        ]);

        $this->postJson('/api/public/programs/dep-valid/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [
                (string) $adult->getKey() => 2,
                (string) $child->getKey() => 4,
            ],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ])->assertCreated()->assertJsonPath('data.total_tickets', 6);
    }

    public function test_booking_options_explain_the_constraints_of_a_trip_without_the_internal_note(): void
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'constrained']);
        $adult = TicketType::factory()->forProgram($program)->create();
        Trip::factory()->forProgram($program)->withTicketConstraints([$adult->getKey()], min: 2, max: 6)
            ->create(['scheduled_departure_at' => now()->addWeek()]);
        Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeeks(2)]);

        $this->getJson('/api/public/programs/constrained/booking-options')
            ->assertOk()
            ->assertJsonPath('data.trips.0.ticket_constraints', [
                'allowed_ticket_type_ids' => [$adult->getKey()],
                'min_per_booking' => 2,
                'max_per_booking' => 6,
            ])
            ->assertJsonPath('data.trips.1.ticket_constraints', null)
            ->assertDontSee('Internal note');
    }

    #[DataProvider('bookingsOnAConstrainedTrip')]
    public function test_store_enforces_the_constraints_of_the_trip(int $adults, int $children, ?string $refusal): void
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'constrained']);
        [$adult, $student, $child] = TicketType::factory()->forProgram($program)
            ->forEachSequence(['title' => 'Adult'], ['title' => 'Student'], ['title' => 'Child'])
            ->create(['min_per_purchase' => 0, 'max_per_purchase' => null]);
        $deletedTypeId = strtolower((string) Str::ulid());
        $trip = Trip::factory()->forProgram($program)
            ->withTicketConstraints([$adult->getKey(), $student->getKey(), $deletedTypeId], min: 3, max: 4)
            ->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->update(['capacity' => 20]);

        $response = $this->postJson('/api/public/programs/constrained/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            // The total counts, whatever the types.
            'ticket_quantities' => [$adult->getKey() => $adults, $student->getKey() => 1, $child->getKey() => $children],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CA',
        ]);

        if ($refusal === null) {
            $response->assertCreated();
        } else {
            $response->assertUnprocessable()->assertJsonPath('errors.ticket_quantities.0', $refusal);
        }
        $this->assertDatabaseCount('bookings', $refusal === null ? 1 : 0);
    }

    /**
     * @return array<string, array{int, int, ?string}>
     */
    public static function bookingsOnAConstrainedTrip(): array
    {
        return [
            'at the minimum' => [2, 0, null],
            'at the maximum' => [3, 0, null],
            'below the minimum' => [1, 0, 'Tickets per booking on this trip: at least 3.'],
            'above the maximum' => [4, 0, 'Tickets per booking on this trip: at most 4.'],
            'a type that is not allowed' => [2, 1, 'This trip does not accept Child tickets.'],
        ];
    }

    public function test_store_validates_country(): void
    {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create(['slug' => 'bad-country']);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $type = TicketType::factory()->forProgram($program)->create();

        $this->postJson('/api/public/programs/bad-country/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
        ])->assertUnprocessable()->assertJsonValidationErrors(['country']);

        $this->postJson('/api/public/programs/bad-country/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [(string) $type->getKey() => 1],
            'contact_name' => 'A',
            'contact_email' => 'a@example.com',
            'country' => 'CAN',
        ])->assertUnprocessable()->assertJsonValidationErrors(['country']);
    }
}
