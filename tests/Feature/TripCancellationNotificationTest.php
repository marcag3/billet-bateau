<?php

namespace Tests\Feature;

use App\Data\PowerSync\Voyages\VoyagePatchData;
use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingReactivationNotification;
use App\Notifications\TripCancellationNotification;
use App\Support\Voyages\VoyageLifecycle;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Mime\Email;
use Tests\TestCase;

class TripCancellationNotificationTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    private Trip $trip;

    private Voyage $voyage;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-12-20T12:00:00Z');

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create([
            'name' => 'Harbor Tours',
            'slug' => 'harbor-tours',
            'is_active' => true,
            'end_date' => '2027-06-01',
            'timezone' => 'America/Toronto',
            'email_signature' => "L'équipe du quai, 418 555-0199",
        ]);
        $this->trip = $this->trip('2026-12-24T16:15:00Z');
        $this->voyage = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
        $this->booking = Booking::factory()->forTrip($this->trip)->create([
            'contact_name' => 'Marie',
            'contact_email' => 'marie@example.com',
            'contact_locale' => 'fr',
        ]);
        BookingTicket::factory()->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
        ]);
    }

    /**
     * @param  list<string>  $expected
     */
    #[TestWith(['fr', '2026-12-24T16:15:00Z', 'Votre sortie du 24 décembre à 11 h 15 est annulée', ["n'aura pas lieu", 'Motif : Vents trop forts', 'Voir les autres sorties', 'Une question ?']])]
    #[TestWith(['en', '2026-12-24T16:15:00Z', 'Your trip on December 24 at 11:15 AM is cancelled', ['will not take place', 'Reason: Vents trop forts', 'See other trips', 'Any questions?']])]
    #[TestWith(['fr', '2027-01-02T01:00:00Z', 'Votre sortie du 1er janvier 2027 à 20 h 00 est annulée', []])]
    #[TestWith(['en', '2027-01-02T01:00:00Z', 'Your trip on January 1, 2027 at 8:00 PM is cancelled', []])]
    public function test_guest_reads_that_the_trip_will_not_take_place(string $locale, string $departure, string $subject, array $expected): void
    {
        $this->trip->update(['scheduled_departure_at' => $departure]);
        $this->booking->update(['contact_locale' => $locale]);

        $this->upload(['status' => 'cancelled', 'cancellation_reason' => 'Vents trop forts'])
            ->assertJsonPath('results.0.status', 'applied');

        $mail = $this->sentMail();
        $this->assertSame($subject, $mail->getSubject());
        $text = (string) $mail->getTextBody();
        foreach ([...$expected, 'Harbor Tours', '418 555-0199'] as $part) {
            $this->assertStringContainsString($part, $text);
        }
    }

    public function test_without_a_reason_or_a_signature_the_mail_mentions_neither(): void
    {
        $this->program->update(['email_signature' => null]);

        $this->upload(['status' => 'cancelled'])->assertJsonPath('results.0.status', 'applied');

        $text = (string) $this->sentMail()->getTextBody();
        $this->assertStringNotContainsString('Motif', $text);
        $this->assertStringNotContainsString('Une question ?', $text);
        $this->assertNull($this->voyage->refresh()->cancellation_reason);
    }

    public function test_reason_reaches_the_guest_as_written_without_formatting_or_links(): void
    {
        $reason = '<b>Vent</b> *fort* & [cliquez](https://evil.example) # `x` _y_ été 🌊';

        $this->upload(['status' => 'cancelled', 'cancellation_reason' => $reason]);

        $mail = $this->sentMail();
        $this->assertStringContainsString($reason, (string) $mail->getTextBody());
        $html = (string) $mail->getHtmlBody();
        $this->assertStringNotContainsString('<b>Vent', $html);
        $this->assertStringNotContainsString('href="https://evil.example', $html);
        $this->assertStringContainsString($reason, html_entity_decode(strip_tags($html), ENT_QUOTES));
    }

    public function test_link_leads_to_the_program_while_it_has_trips_to_book_and_to_the_home_page_otherwise(): void
    {
        $this->assertSame(url('/'), $this->linkOfCancellation());

        $this->trip('2026-12-26T16:15:00Z');
        $this->assertSame(url('/programs/harbor-tours'), $this->linkOfCancellation());

        $this->program->update(['is_active' => false]);
        $this->assertSame(url('/'), $this->linkOfCancellation());

        $this->program->update(['is_active' => true, 'end_date' => '2026-12-19']);
        $this->assertSame(url('/'), $this->linkOfCancellation());
    }

    public function test_an_email_sent_late_never_contradicts_the_booking(): void
    {
        app(VoyageLifecycle::class)->cancel($this->voyage);
        app(VoyageLifecycle::class)->change($this->voyage->refresh(), new VoyagePatchData(status: 'ready'));
        $this->assertCount(2, $this->sentMails());

        $this->sendLate(TripCancellationNotification::class);
        $this->assertCount(2, $this->sentMails());
        $this->sendLate(BookingReactivationNotification::class);
        $this->assertCount(3, $this->sentMails());

        app(VoyageLifecycle::class)->cancel($this->voyage);
        $this->assertCount(4, $this->sentMails());
        $this->sendLate(BookingReactivationNotification::class);
        $this->assertCount(4, $this->sentMails());
        $this->sendLate(TripCancellationNotification::class);
        $this->assertCount(5, $this->sentMails());
    }

    public function test_the_first_cancellation_keeps_its_reason_and_sends_the_only_email(): void
    {
        $this->upload(['status' => 'cancelled', 'cancellation_reason' => 'Vent'])->assertJsonPath('results.0.status', 'applied');
        $this->upload(['status' => 'cancelled', 'cancellation_reason' => 'Bris'])->assertJsonPath('results.0.status', 'applied');
        $this->upload([
            'trip_id' => $this->trip->getKey(),
            'water_route_id' => $this->voyage->water_route_id,
            'status' => 'cancelled',
            'cancellation_reason' => 'Autre',
        ], op: 'PUT', id: (string) Str::ulid())->assertJsonPath('results.0.status', 'applied');

        $this->assertSame('Vent', $this->voyage->refresh()->cancellation_reason);
        $this->assertCount(1, $this->sentMails());
    }

    public function test_restoring_the_trip_forgets_the_reason(): void
    {
        $this->upload(['status' => 'cancelled', 'cancellation_reason' => 'Vent']);
        $this->upload(['status' => 'ready']);
        $this->assertNull($this->voyage->refresh()->cancellation_reason);

        $this->upload(['status' => 'cancelled']);
        $this->assertStringNotContainsString('Vent', (string) $this->sentMails()->last()->getTextBody());
    }

    public function test_a_trip_without_a_voyage_and_a_late_sale_get_the_reason_too(): void
    {
        $trip = $this->trip('2026-12-25T16:15:00Z');
        $this->upload([
            'trip_id' => $trip->getKey(),
            'water_route_id' => $trip->product->water_route_id,
            'status' => 'cancelled',
            'cancellation_reason' => "  Vent\n fort ",
        ], op: 'PUT', id: $trip->getKey())->assertJsonPath('results.0.status', 'applied');
        $this->assertSame('Vent fort', Voyage::query()->findOrFail($trip->getKey())->cancellation_reason);

        $this->upload([
            'program_id' => $this->program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => 'Paul',
            'contact_email' => 'paul@example.com',
        ], op: 'PUT', id: (string) Str::ulid(), type: 'bookings')->assertJsonPath('results.0.status', 'applied');

        $mail = $this->sentMail();
        $this->assertSame('paul@example.com', $mail->getTo()[0]->getAddress());
        $this->assertStringContainsString('Motif : Vent fort', (string) $mail->getTextBody());
    }

    public function test_reason_longer_than_the_limit_is_refused(): void
    {
        $this->upload(['status' => 'cancelled', 'cancellation_reason' => str_repeat('é', 151)])
            ->assertJsonPath('results.0.status', 'rejected');
        $this->assertSame(VoyageStatus::Ready, $this->voyage->refresh()->status);

        $this->upload(['status' => 'cancelled', 'cancellation_reason' => str_repeat('é', 150)])
            ->assertJsonPath('results.0.status', 'applied');
    }

    private function trip(string $departure): Trip
    {
        return Trip::factory()->withWaterRoute()->forProgram($this->program)->create(['scheduled_departure_at' => $departure]);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function upload(array $data, string $op = 'PATCH', ?string $id = null, string $type = 'voyages'): TestResponse
    {
        return $this->actingAs($this->staff)->postJson('/api/powersync/upload', [
            'crud' => [['op' => $op, 'type' => $type, 'id' => $id ?? $this->voyage->getKey(), 'data' => $data]],
        ])->assertOk();
    }

    private function linkOfCancellation(): string
    {
        $this->booking->forceFill([
            'deleted_at' => now(),
            'cancelled_by' => BookingCancelledBy::Staff,
            'cancelled_by_voyage_id' => $this->voyage->getKey(),
        ])->save();

        return (string) $this->toMail(new TripCancellationNotification($this->booking->fresh()))->actionUrl;
    }

    /**
     * What the queue does when it tries again: the booking is read anew.
     *
     * @param  class-string<TripCancellationNotification|BookingReactivationNotification>  $notification
     */
    private function sendLate(string $notification): void
    {
        $booking = Booking::withTrashed()->findOrFail($this->booking->getKey());

        Notification::sendNow(Notification::route('mail', 'marie@example.com'), new $notification($booking));
    }

    /**
     * @return Collection<int, Email>
     */
    private function sentMails(): Collection
    {
        return Mail::mailer()->getSymfonyTransport()->messages()->map(static fn ($message) => $message->getOriginalMessage());
    }

    private function sentMail(): Email
    {
        return $this->sentMails()->sole();
    }
}
