<?php

namespace Tests\Feature;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\BookingDepartureReminderNotification;
use App\Notifications\BookingModifiedNotification;
use App\Notifications\BookingReactivationNotification;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Notifications\Notification as BaseNotification;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Mime\Email;
use Tests\TestCase;

class BookingMailWhereAndWhenTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('mailsOfAnActiveBooking')]
    public function test_address_reaches_the_guest_as_written_with_a_link_to_a_map(Closure $makeNotification): void
    {
        $line = '1_2_ quai <b>Est</b> & *Fils* [ici](https://evil.example)';
        $booking = $this->booking(['line_1' => $line, 'line_2' => 'Porte B', 'city' => 'Québec', 'postal_code' => 'G1K 1A1']);

        $mail = $this->send($makeNotification($booking), 'fr');

        $address = "Adresse : {$line}, Porte B, Québec, G1K 1A1";
        $mapUrl = 'https://www.google.com/maps/search/?api=1&query='.rawurlencode("{$line}, Québec, G1K 1A1");
        $html = (string) $mail->getHtmlBody();
        $this->assertStringContainsString($address, (string) $mail->getTextBody());
        $this->assertStringContainsString($mapUrl, (string) $mail->getTextBody());
        $this->assertStringContainsString($address, html_entity_decode(strip_tags($html), ENT_QUOTES));
        $this->assertStringContainsString('href="'.e($mapUrl).'"', $html);
        $this->assertStringNotContainsString('href="https://evil.example', $html);
    }

    /**
     * @return array<string, array{Closure(Booking): BaseNotification}>
     */
    public static function mailsOfAnActiveBooking(): array
    {
        return [
            'confirmation' => [static fn (Booking $booking) => new BookingConfirmationNotification($booking)],
            'reminder' => [static fn (Booking $booking) => new BookingDepartureReminderNotification($booking, DepartureReminder::Early)],
            'modification' => [static fn (Booking $booking) => new BookingModifiedNotification($booking)],
            'reactivation' => [static fn (Booking $booking) => new BookingReactivationNotification($booking)],
        ];
    }

    public function test_address_without_a_street_has_no_link_to_a_map(): void
    {
        $text = $this->confirmationText($this->booking(['line_1' => ' ', 'city' => 'Québec']), 'en');

        $this->assertStringContainsString("Address: Québec\n", $text);
        $this->assertStringNotContainsString('google.com/maps', $text);
    }

    public function test_program_without_an_address_shows_none(): void
    {
        $this->assertStringNotContainsString('Address', $this->confirmationText($this->booking(), 'en'));
    }

    #[TestWith(['fr', '2026-12-24T15:55:00Z', 'au plus tard le jeudi 24 décembre à 10 h 50.'])]
    #[TestWith(['en', '2026-12-24T15:55:00Z', 'no later than 10:50 AM on Thursday, December 24.'])]
    #[TestWith(['fr', '2027-01-01T05:02:00Z', 'au plus tard le jeudi 31 décembre à 23 h 57.'])]
    #[TestWith(['fr', '2027-01-01T05:30:00Z', 'au plus tard le vendredi 1er janvier à 0 h 25.'])]
    public function test_arrival_instruction_names_the_day_of_the_deadline(string $locale, string $departure, string $expected): void
    {
        $booking = $this->booking();
        $booking->trip->update(['scheduled_departure_at' => $departure]);

        $this->assertStringContainsString($expected, $this->confirmationText($booking, $locale));
    }

    #[TestWith([2500, false, true])]
    #[TestWith([null, true, true])]
    #[TestWith([0, false, false])]
    public function test_confirmation_says_that_guests_pay_on_site_unless_everything_is_free(?int $cents, bool $isPayWhatYouCan, bool $isExpected): void
    {
        $booking = $this->booking();
        $booking->bookingTickets->sole()->ticketType->update(['price_cents' => $cents, 'is_pay_what_you_can' => $isPayWhatYouCan]);

        $this->assertSame($isExpected, str_contains(
            $this->confirmationText($booking, 'fr'),
            'Rien à payer maintenant : le paiement se fait sur place.',
        ));
    }

    /**
     * @param  array<string, string>  $address
     */
    private function booking(array $address = []): Booking
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create([
            'line_1' => null,
            'line_2' => null,
            'city' => null,
            'postal_code' => null,
            'country' => null,
            'timezone' => 'America/Toronto',
            ...$address,
        ]);
        $booking = Booking::factory()->forTrip(Trip::factory()->forProgram($program)->create())->create();
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($program)->create()->getKey(),
        ]);

        return $booking;
    }

    private function confirmationText(Booking $booking, string $locale): string
    {
        return (string) $this->send(new BookingConfirmationNotification($booking), $locale)->getTextBody();
    }

    private function send(BaseNotification $notification, string $locale): Email
    {
        Notification::sendNow((new AnonymousNotifiable)->route('mail', 'alex@example.com'), $notification->locale($locale));

        return Mail::mailer()->getSymfonyTransport()->messages()->sole()->getOriginalMessage();
    }
}
