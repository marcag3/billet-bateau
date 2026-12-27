<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\Program;
use App\Models\ProgramInvitation;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingCancellationNotification;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\BookingDepartureReminderNotification;
use App\Notifications\BookingModifiedNotification;
use App\Notifications\BookingReactivationNotification;
use App\Notifications\ConfirmBookingEmailNotification;
use App\Notifications\ConfirmNewEmailNotification;
use App\Notifications\CustomerLoginLinkNotification;
use App\Notifications\EmailChangeRequestedNotification;
use App\Notifications\ProgramInvitationNotification;
use App\Notifications\TripCancellationNotification;
use App\Support\Bookings\BookingLifecycle;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Notifications\Notification as BaseNotification;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Mime\Email;
use Tests\TestCase;

/**
 * Names, titles and descriptions show in the emails as they were typed, and the name of a guest never makes a link.
 */
class NotificationMailFreeTextTest extends TestCase
{
    use RefreshDatabase;

    private const string GUEST_NAME = 'Alex [a](https://example.org/b) <a href="https://example.org">c</a> www.example.org example.com';

    /** What a mail client turns into a link by itself. */
    private const string WEB_ADDRESS = '~://|www\.\w|example\.(?:org|com)~i';

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('guestMails')]
    public function test_name_of_a_guest_makes_no_link(Closure $makeNotification, string $locale): void
    {
        $mail = $this->send($makeNotification($this->booking(self::GUEST_NAME)), $locale);

        $greeting = ($locale === 'fr' ? 'Bonjour' : 'Hello').' Alex [a]';
        $this->assertStringNotContainsString('href="https://example.org', (string) $mail->getHtmlBody());
        foreach ([$this->shownText($mail), (string) $mail->getTextBody()] as $text) {
            $line = collect(explode("\n", $text))->sole(fn (string $line): bool => str_contains($line, $greeting));
            $this->assertDoesNotMatchRegularExpression(self::WEB_ADDRESS, $line);
            $this->assertStringNotContainsString('&#', $line);
        }
        foreach ($mail->getAttachments() as $attachment) {
            $contact = Str::between(str_replace("\r\n ", '', $attachment->getBody()), 'Contact', '\n');
            $this->assertStringContainsString('Alex [a]', $contact);
            $this->assertDoesNotMatchRegularExpression(self::WEB_ADDRESS, $contact);
        }
    }

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('guestMails')]
    public function test_ordinary_name_reads_as_typed(Closure $makeNotification, string $locale): void
    {
        $name = "Dr. J.-F. O'Brien-Côté";

        $mail = $this->send($makeNotification($this->booking($name)), $locale);

        $greeting = ($locale === 'fr' ? 'Bonjour ' : 'Hello ').$name.',';
        $this->assertStringContainsString($greeting, $this->shownText($mail));
        $this->assertStringContainsString($greeting, (string) $mail->getTextBody());
    }

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('mails')]
    public function test_texts_of_staff_read_as_typed(Closure $makeNotification, string $locale): void
    {
        $texts = [
            'program' => "Quai *1* & [d](https://example.org/d) <b>l'Anse</b>",
            'product' => "Tour *2* & [e](https://example.org/e) <b>l'Île</b>",
            'description' => "Vue *3* & [f](https://example.org/f) <b>d'en haut</b>",
            'ticket' => "Aîné *4* & [g](https://example.org/g) <b>d'ici</b>",
        ];
        $booking = $this->booking('Alex');
        $booking->program->update(['name' => $texts['program']]);
        $booking->trip->product->update(['name' => $texts['product'], 'description' => $texts['description']]);
        $booking->bookingTickets->first()->ticketType->update(['title' => $texts['ticket']]);

        $mail = $this->send($makeNotification($booking->fresh()), $locale);

        $this->assertStringNotContainsString('href="https://example.org', (string) $mail->getHtmlBody());
        $this->assertStringNotContainsString('&#', (string) $mail->getSubject());
        foreach ([$this->shownText($mail), (string) $mail->getTextBody()] as $text) {
            $this->assertStringNotContainsString('&#', $text);
            foreach ($texts as $typed) {
                // An email leaves some of them out: each one it has is whole.
                $this->assertSame(substr_count($text, substr($typed, -12)), substr_count($text, $typed));
            }
        }
    }

    public function test_guest_known_by_their_address_only_is_greeted_without_it(): void
    {
        $customer = Customer::factory()->create(['name' => 'alex@example.com']);

        $mail = $this->send(new CustomerLoginLinkNotification($customer, 'https://example.net', 30), 'fr');

        $this->assertStringContainsString("# Bonjour,\n", (string) $mail->getTextBody());
    }

    public function test_every_mail_is_covered(): void
    {
        $covered = array_map(
            fn (Closure $makeNotification): string => class_basename($makeNotification($this->booking('Alex'))),
            array_values(self::makers()),
        );
        $existing = array_map(
            static fn (\SplFileInfo $file): string => $file->getBasename('.php'),
            File::files(app_path('Notifications')),
        );

        $this->assertEqualsCanonicalizing($existing, $covered);
    }

    /**
     * @return array<string, array{Closure(Booking): BaseNotification, string}>
     */
    public static function mails(): array
    {
        $cases = [];
        foreach (self::makers() as $name => $makeNotification) {
            foreach (['fr', 'en'] as $locale) {
                $cases["{$name}, {$locale}"] = [$makeNotification, $locale];
            }
        }

        return $cases;
    }

    /**
     * All but the invitation, which greets nobody by name.
     *
     * @return array<string, array{Closure(Booking): BaseNotification, string}>
     */
    public static function guestMails(): array
    {
        return array_filter(self::mails(), static fn (string $name): bool => ! str_starts_with($name, 'invitation'), ARRAY_FILTER_USE_KEY);
    }

    /**
     * @return array<string, Closure(Booking): BaseNotification>
     */
    private static function makers(): array
    {
        return [
            'confirmation' => static fn (Booking $booking) => new BookingConfirmationNotification($booking),
            'email confirmation' => static fn (Booking $booking) => new ConfirmBookingEmailNotification($booking, 'https://example.net'),
            'login link' => static fn (Booking $booking) => new CustomerLoginLinkNotification(Customer::fromBooking($booking), 'https://example.net', 30),
            'email change' => static fn (Booking $booking) => new ConfirmNewEmailNotification((string) $booking->contact_name, 'https://example.net', 60),
            'email change notice' => static fn (Booking $booking) => new EmailChangeRequestedNotification((string) $booking->contact_name, 'new@example.net'),
            'reminder' => static fn (Booking $booking) => new BookingDepartureReminderNotification($booking, DepartureReminder::Early),
            'modification' => static fn (Booking $booking) => new BookingModifiedNotification($booking),
            'cancellation' => static function (Booking $booking): BookingCancellationNotification {
                $booking->forceFill(['cancelled_by' => BookingCancelledBy::Staff])->save();
                $booking->delete();

                return new BookingCancellationNotification($booking);
            },
            'trip cancellation' => static function (Booking $booking): TripCancellationNotification {
                $booking = app(BookingLifecycle::class)->cancelAllWithTrip(Voyage::factory()->forTrip($booking->trip)->create())->sole();

                return new TripCancellationNotification($booking);
            },
            'reactivation' => static fn (Booking $booking) => new BookingReactivationNotification($booking),
            'invitation' => static fn (Booking $booking) => new ProgramInvitationNotification(
                ProgramInvitation::query()->create([
                    'program_id' => $booking->program_id,
                    'invited_by_user_id' => User::factory()->create()->id,
                    'email' => 'alex@example.com',
                    'role' => 'admin',
                    'token_hash' => hash('sha256', Str::random()),
                    'expires_at' => now()->addDays(7),
                ]),
                Str::random(64),
            ),
        ];
    }

    private function booking(string $contactName): Booking
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create(['email_signature' => null]);
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addDay()]);
        $booking = Booking::factory()->forTrip($trip)->create(['contact_name' => $contactName]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($program)->create()->getKey(),
        ]);

        return $booking;
    }

    private function send(BaseNotification $notification, string $locale): Email
    {
        Notification::sendNow((new AnonymousNotifiable)->route('mail', 'alex@example.com'), $notification->locale($locale));

        return Mail::mailer()->getSymfonyTransport()->messages()->sole()->getOriginalMessage();
    }

    private function shownText(Email $mail): string
    {
        return html_entity_decode(strip_tags((string) $mail->getHtmlBody()), ENT_QUOTES);
    }
}
