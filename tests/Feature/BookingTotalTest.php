<?php

namespace Tests\Feature;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Notifications\BookingCancellationNotification;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\BookingDepartureReminderNotification;
use App\Notifications\BookingModifiedNotification;
use App\Notifications\BookingReactivationNotification;
use App\Notifications\ConfirmBookingEmailNotification;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Notifications\Notification as BaseNotification;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Mime\Email;
use Tests\TestCase;

class BookingTotalTest extends TestCase
{
    use RefreshDatabase;

    private const string EMAIL = 'alex@example.com';

    private const string PAYMENT_NOTE = 'Rien à payer maintenant : le paiement se fait sur place.';

    private User $staff;

    private Program $program;

    private Trip $trip;

    private TicketType $adult;

    private TicketType $child;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create([
            'slug' => 'harbor',
            'is_active' => true,
            'end_date' => now()->addYear(),
        ]);
        $this->trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $this->trip->product->update(['capacity' => 20]);
        $this->adult = $this->ticketType('Adulte', 2500);
        $this->child = $this->ticketType('Enfant', 1000);
        $this->booking = Booking::factory()->forTrip($this->trip)->create(['contact_email' => self::EMAIL]);
    }

    public function test_an_online_booking_keeps_its_total_when_the_price_of_a_type_changes(): void
    {
        Notification::fake();

        $created = $this->postJson('/api/public/programs/harbor/bookings', [
            'trip_id' => $this->trip->getKey(),
            'ticket_quantities' => [$this->adult->getKey() => 2, $this->child->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => self::EMAIL,
            'country' => 'CA',
        ])->assertCreated()->assertJsonPath('data.total', $this->total(6000));

        $this->adult->update(['price_cents' => 9900]);
        $this->child->update(['is_pay_what_you_can' => true]);

        $this->postJson('/api/public/bookings/hold', ['token' => $created->json('data.guest_token')])
            ->assertOk()
            ->assertJsonPath('data.total', $this->total(6000));
        Booking::query()->whereKey($created->json('data.id'))->update(['confirmation_expires_at' => null]);
        $this->booking->forceDelete();
        $this->customerBookings()->assertJsonPath('data.0.total', $this->total(6000));
    }

    public function test_a_queued_write_without_a_price_is_accepted_and_the_first_price_stays_when_it_is_sent_again(): void
    {
        $id = (string) Str::ulid();
        $put = ['op' => 'PUT', 'type' => 'booking_tickets', 'id' => $id, 'data' => [
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => $this->adult->getKey(),
            'name' => 'Alice',
            'country' => 'CA',
        ]];

        $this->upload($put);
        $this->adult->update(['price_cents' => 9900]);
        $this->upload($put);
        $this->upload(['op' => 'PATCH', 'type' => 'booking_tickets', 'id' => $id, 'data' => [
            'ticket_type_id' => $this->adult->getKey(), 'name' => 'Bob',
        ]]);

        $this->assertSame($this->total(2500), $this->shownTotal());
    }

    public function test_seats_added_later_take_the_price_of_that_day_and_the_others_keep_theirs(): void
    {
        $this->ticket($this->adult);
        $this->adult->update(['price_cents' => 3000]);

        $this->upload(['op' => 'PUT', 'type' => 'booking_tickets', 'id' => (string) Str::ulid(), 'data' => [
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => $this->adult->getKey(),
            'name' => 'Alice',
            'country' => 'CA',
        ]]);

        $this->customerBookings()
            ->assertJsonPath('data.0.total', $this->total(5500))
            ->assertJsonMissingPath("data.0.ticket_prices.{$this->adult->getKey()}");
    }

    #[TestWith(['PUT'])]
    #[TestWith(['PATCH'])]
    public function test_a_ticket_that_changes_type_takes_the_price_of_the_new_type(string $op): void
    {
        $ticket = $this->ticket($this->adult);

        $this->upload(['op' => $op, 'type' => 'booking_tickets', 'id' => $ticket->getKey(), 'data' => ['ticket_type_id' => $this->child->getKey()]]);

        $this->assertSame($this->total(1000), $this->shownTotal());
    }

    public function test_a_booking_made_before_prices_were_recorded_has_no_total(): void
    {
        $this->unrecordedTicket($this->adult);

        $this->customerBookings()
            ->assertJsonPath('data.0.total', null)
            ->assertJsonMissingPath("data.0.ticket_prices.{$this->adult->getKey()}");
    }

    public function test_one_ticket_without_a_recorded_price_hides_the_whole_total(): void
    {
        $this->unrecordedTicket($this->adult);
        $this->ticket($this->child);

        $this->customerBookings()
            ->assertJsonPath('data.0.total', null)
            ->assertJsonPath("data.0.ticket_prices.{$this->child->getKey()}", $this->total(1000));
        $this->assertStringNotContainsString('Total', $this->text(new BookingModifiedNotification($this->booking)));
    }

    public function test_a_cancelled_booking_has_no_total(): void
    {
        $this->ticket($this->adult);
        $this->booking->delete();

        $this->assertNull($this->shownTotal());
        $this->assertStringNotContainsString('Total', $this->text(new BookingCancellationNotification($this->booking)));
    }

    public function test_a_booking_whose_seat_was_given_away_has_no_total(): void
    {
        $this->ticket($this->adult);
        $this->ticket($this->adult)->update(['released_at' => now()]);

        $this->assertNull($this->shownTotal());
    }

    public function test_the_number_of_queries_does_not_grow_with_the_bookings(): void
    {
        $this->ticket($this->adult);
        $this->customerBookings();
        $count = fn (): int => count(DB::getRawQueryLog());

        DB::enableQueryLog();
        $this->getJson('/api/customer/bookings')->assertJsonCount(1, 'data');
        $before = $count();
        foreach (range(1, 3) as $_) {
            $this->booking = Booking::factory()->forTrip($this->trip)->create(['contact_email' => self::EMAIL]);
            $this->ticket($this->child);
        }
        DB::flushQueryLog();
        $this->getJson('/api/customer/bookings')->assertJsonCount(4, 'data');

        $this->assertSame($before, $count());
    }

    /**
     * @param  array{int|null, bool}  $price
     */
    #[TestWith([[0, false], 'fr', 'Total : 25,00 $', true])]
    #[TestWith([[0, false], 'en', 'Total: $25.00', true])]
    #[TestWith([[900, true], 'fr', 'Total : 25,00 $ + prix libre', true])]
    #[TestWith([[900, true], 'en', 'Total: $25.00 + pay what you can', true])]
    #[TestWith([[null, false], 'fr', 'Total : 25,00 $ + prix non indiqué', true])]
    #[TestWith([[null, false], 'en', 'Total: $25.00 + price not listed', true])]
    #[TestWith([[null, true], 'fr', 'Total : Prix libre', false])]
    #[TestWith([[0, false], 'fr', 'Total : Gratuit', false])]
    #[TestWith([[0, false], 'en', 'Total: Free', false])]
    public function test_emails_word_the_total_as_the_booking_page_does(array $price, string $locale, string $expected, bool $hasAdult): void
    {
        [$cents, $isPayWhatYouCan] = $price;
        $this->child->update(['price_cents' => $cents, 'is_pay_what_you_can' => $isPayWhatYouCan]);
        $this->ticket($this->child);
        if ($hasAdult) {
            $this->ticket($this->adult);
        }

        $mail = $this->send(new BookingConfirmationNotification($this->booking), $locale);

        $this->assertStringContainsString($expected."\n", $this->normalized((string) $mail->getTextBody()));
        $this->assertStringContainsString($expected.'</p>', $this->normalized((string) $mail->getHtmlBody()));
    }

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('mailsOfAnActiveBooking')]
    public function test_every_email_about_an_active_booking_gives_the_recorded_total_and_how_to_pay(Closure $makeNotification): void
    {
        $this->ticket($this->adult);
        $this->ticket($this->adult);
        $this->adult->update(['price_cents' => 0]);

        $text = $this->text($makeNotification($this->booking));

        $this->assertStringContainsString("Billets : 2 × Adulte\n\nTotal : 50,00 $\n\n".self::PAYMENT_NOTE, $text);
    }

    /**
     * @return array<string, array{Closure(Booking): BaseNotification}>
     */
    public static function mailsOfAnActiveBooking(): array
    {
        return [
            'on hold' => [static fn (Booking $booking) => new ConfirmBookingEmailNotification($booking, 'https://example.com')],
            'confirmation' => [static fn (Booking $booking) => new BookingConfirmationNotification($booking)],
            'reminder' => [static fn (Booking $booking) => new BookingDepartureReminderNotification($booking, DepartureReminder::Early)],
            'modification' => [static fn (Booking $booking) => new BookingModifiedNotification($booking)],
            'reactivation' => [static fn (Booking $booking) => new BookingReactivationNotification($booking)],
        ];
    }

    private function ticketType(string $title, int $cents): TicketType
    {
        return TicketType::factory()->forProgram($this->program)->create(['title' => $title, 'price_cents' => $cents, 'max_per_purchase' => 10]);
    }

    private function ticket(TicketType $type): BookingTicket
    {
        return BookingTicket::factory()->create(['booking_id' => $this->booking->getKey(), 'ticket_type_id' => $type->getKey()]);
    }

    private function unrecordedTicket(TicketType $type): void
    {
        BookingTicket::factory()->withoutRecordedPrice()->create(['booking_id' => $this->booking->getKey(), 'ticket_type_id' => $type->getKey()]);
    }

    /**
     * @return array{price_cents: int, has_pay_what_you_can: bool, has_unlisted_price: bool}
     */
    private function total(int $cents): array
    {
        return ['price_cents' => $cents, 'has_pay_what_you_can' => false, 'has_unlisted_price' => false];
    }

    /**
     * @param  array<string, mixed>  $entry
     */
    private function upload(array $entry): void
    {
        $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['crud' => [$entry]])
            ->assertOk()
            ->assertJsonPath('results.0.status', 'applied');
    }

    private function customerBookings(): TestResponse
    {
        Auth::guard('customer')->login(Customer::query()->firstWhere('email', self::EMAIL) ?? Customer::factory()->create(['email' => self::EMAIL]));

        return $this->getJson('/api/customer/bookings')->assertOk();
    }

    /**
     * @return array<string, mixed>|null
     */
    private function shownTotal(): ?array
    {
        return $this->customerBookings()->assertJsonCount(1, 'data')->json('data.0.total');
    }

    private function text(BaseNotification $notification): string
    {
        return $this->normalized((string) $this->send($notification, 'fr')->getTextBody());
    }

    private function normalized(string $text): string
    {
        return str_replace("\u{a0}", ' ', html_entity_decode($text));
    }

    private function send(BaseNotification $notification, string $locale): Email
    {
        $notification->booking->load('bookingTickets.ticketType');
        Notification::sendNow((new AnonymousNotifiable)->route('mail', self::EMAIL), $notification->locale($locale));

        return Mail::mailer()->getSymfonyTransport()->messages()->sole()->getOriginalMessage();
    }
}
