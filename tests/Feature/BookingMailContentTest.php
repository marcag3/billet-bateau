<?php

namespace Tests\Feature;

use App\Actions\SendBookingModifiedNotificationAction;
use App\Enums\BookingCancelledBy;
use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingCancellationNotification;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\BookingDepartureReminderNotification;
use App\Notifications\BookingModifiedNotification;
use App\Notifications\BookingReactivationNotification;
use App\Notifications\CustomerLoginLinkNotification;
use App\Notifications\TripCancellationNotification;
use App\Support\Bookings\BookingLifecycle;
use App\Support\Bookings\BookingSnapshot;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Notifications\Notification as BaseNotification;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Mime\Email;
use Tests\TestCase;

class BookingMailContentTest extends TestCase
{
    use RefreshDatabase;

    private const string EMAIL = 'alex@example.com';

    private Program $program;

    private Booking $booking;

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-12-20 12:00:00');
        $this->program = Program::factory()->withOwner(User::factory()->create())->create([
            'name' => 'Harbor Tours',
            'email_signature' => null,
            'timezone' => 'America/Toronto',
            'is_active' => true,
            'end_date' => '2027-12-31',
        ]);
        $this->token = Str::random(64);
        $this->booking = Booking::factory()->forTrip($this->trip('2026-12-24T15:30:00Z'))->create([
            'contact_email' => self::EMAIL,
            'cancel_token' => $this->token,
            'cancel_token_hash' => hash('sha256', $this->token),
        ]);
        $this->addTickets(TicketType::factory()->forProgram($this->program)->create(['title' => 'Adulte']), 2);
    }

    #[TestWith(['fr', null, "Cordialement,\n\nHarbor Tours\n"])]
    #[TestWith(['en', "  \n ", "Regards,\n\nHarbor Tours\n"])]
    #[TestWith(['fr', "L'équipe *du* quai\r\n- 418 555-0199\n\n[Site](https://example.com) <b>1_2_</b>", "Cordialement,\n\nL'équipe *du* quai\n- 418 555-0199\n\n[Site](https://example.com) <b>1_2_</b>\n"])]
    public function test_mail_is_signed_as_staff_wrote_it_or_with_the_program_name(string $locale, ?string $signature, string $expected): void
    {
        $this->program->update(['email_signature' => $signature]);

        $mail = $this->send(new BookingConfirmationNotification($this->booking->fresh()), $locale);

        $this->assertStringContainsString($expected, (string) $mail->getTextBody());
        $html = str_replace("\n", '', (string) $mail->getHtmlBody());
        $withoutTags = html_entity_decode(strip_tags(preg_replace('/<br\s*\/?>|<\/p>/', "\n", $html)), ENT_QUOTES);
        $this->assertStringContainsString(trim(explode("\n\n", $expected, 2)[1]), $withoutTags);
    }

    public function test_mail_without_a_program_is_signed_with_the_name_of_the_app(): void
    {
        config(['app.name' => 'Billet Bateau']);

        $mail = $this->send(new CustomerLoginLinkNotification(Customer::factory()->create(), 'https://example.com', 30), 'fr');

        $this->assertStringContainsString("Cordialement,\n\nBillet Bateau\n", (string) $mail->getTextBody());
    }

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('mailsOfAnActiveBooking')]
    public function test_guest_finds_the_change_of_departure_before_the_cancellation(Closure $makeNotification): void
    {
        $mail = $this->send($makeNotification($this->booking), 'fr');

        $change = 'Changer ou voir ma réservation: '.url('/customer/bookings');
        $this->assertStringContainsString($change, (string) $mail->getTextBody());
        $this->assertStringContainsString('réservation: '.url('/customer/bookings')."\n", Str::before((string) $mail->getTextBody(), url('/bookings/cancel/'.$this->token)));
        $html = (string) $mail->getHtmlBody();
        $this->assertStringContainsString('href="'.url('/customer/bookings').'"', $html);
        $this->assertStringContainsString('href="'.url('/bookings/cancel/'.$this->token).'"', $html);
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

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('mailsOfAnActiveBooking')]
    public function test_every_mail_describes_an_active_booking_alike(Closure $makeNotification): void
    {
        $this->program->update(['city' => 'Québec']);
        $this->booking->trip->product->update(['name' => 'Tour des îles', 'description' => 'Habillez-vous chaudement.']);
        BookingTicket::query()->update(['price_cents' => 2500, 'is_pay_what_you_can' => false]);

        $text = $this->text($makeNotification($this->booking->fresh()));

        $this->assertStringContainsString(implode("\n\n", [
            "Référence de réservation : {$this->booking->getKey()}",
            'Sortie : Tour des îles',
            'Départ : jeudi 24 décembre 2026 à 10:30',
            '**Soyez au quai au plus tard 5 minutes avant le départ. Après, votre place pourra être cédée.** Pour votre sortie : au plus tard le jeudi 24 décembre à 10 h 25.',
            'Adresse : Québec',
            'Billets : 2 × Adulte',
            "Total : 50,00\u{a0}$",
            'Rien à payer maintenant : le paiement se fait sur place.',
            'Habillez-vous chaudement.',
        ]), $text);
    }

    public function test_guest_booked_by_staff_finds_the_change_of_departure(): void
    {
        // Only online bookings have a link to cancel.
        $this->booking->update(['cancel_token' => null, 'cancel_token_hash' => null]);

        $text = $this->text(new BookingModifiedNotification($this->booking));

        $this->assertStringContainsString('Changer ou voir ma réservation: '.url('/customer/bookings'), $text);
        $this->assertStringNotContainsString('/bookings/cancel/', $text);
    }

    public function test_mail_about_a_booking_on_hold_does_not_send_to_a_page_that_leaves_it_out(): void
    {
        $this->booking->update(['confirmation_expires_at' => now()->addMinutes(10)]);

        $text = $this->text(new BookingReactivationNotification($this->booking));

        $this->assertStringNotContainsString('/customer/bookings', $text);
        $this->assertStringContainsString('Annuler la réservation: '.url('/bookings/cancel/'.$this->token), $text);
    }

    public function test_mail_promises_no_change_once_the_booking_is_blocked(): void
    {
        Passenger::factory()->create(['booking_id' => $this->booking->getKey()]);

        $text = $this->text(new BookingModifiedNotification($this->booking));

        $this->assertStringContainsString('Voir ma réservation: '.url('/customer/bookings'), $text);
        $this->assertStringNotContainsString('Change', $text);
        $this->assertStringNotContainsString('/bookings/cancel/', $text);
    }

    public function test_mail_promises_no_other_departure_once_the_program_is_closed(): void
    {
        $this->program->update(['is_active' => false]);

        $text = $this->text(new BookingConfirmationNotification($this->booking->fresh()));

        $this->assertStringContainsString('Voir ma réservation: '.url('/customer/bookings'), $text);
        $this->assertStringNotContainsString('Change', $text);
        $this->assertStringContainsString('Annuler la réservation: ', $text);
    }

    public function test_modification_shows_the_old_and_the_new_departure_with_the_arrival_time(): void
    {
        $before = BookingSnapshot::of($this->booking->getKey());
        $this->booking->update(['trip_id' => $this->trip('2026-12-26T19:00:00Z')->getKey(), 'contact_locale' => 'en']);

        SendBookingModifiedNotificationAction::run($this->booking->getKey(), $before);

        $text = (string) $this->sentMail()->getTextBody();
        $this->assertStringContainsString('New departure: Saturday, December 26, 2026 at 2:00 PM', $text);
        $this->assertStringContainsString('Previous departure: Thursday, December 24, 2026 at 10:30 AM', $text);
        $this->assertStringContainsString('no later than 1:55 PM on Saturday, December 26.', $text);
        $this->assertStringNotContainsString('Previous tickets', $text);
    }

    public function test_modification_shows_the_old_and_the_new_tickets(): void
    {
        $this->addTickets(TicketType::factory()->forProgram($this->program)->create(['title' => 'Enfant']), 1);
        $before = BookingSnapshot::of($this->booking->getKey());
        BookingTicket::query()->where('booking_id', $this->booking->getKey())->oldest('id')->first()->delete();

        $text = $this->text(new BookingModifiedNotification($this->booking->fresh(), $before));

        $this->assertMatchesRegularExpression('/Nouveaux billets : .*1 × Adulte/', $text);
        $this->assertMatchesRegularExpression('/Anciens billets : .*2 × Adulte/', $text);
        $this->assertStringNotContainsString('Ancien départ', $text);
    }

    public function test_modification_names_the_previous_outing_when_it_is_another_one(): void
    {
        $this->booking->trip->product->update(['name' => 'Coucher *de* soleil']);
        $before = BookingSnapshot::of($this->booking->getKey());
        $other = $this->trip('2026-12-24T15:30:00Z');
        $other->product->update(['name' => 'Tour des îles']);
        $this->booking->update(['trip_id' => $other->getKey()]);

        $text = $this->text(new BookingModifiedNotification($this->booking->fresh(), $before));

        $this->assertStringContainsString('Nouvelle sortie : Tour des îles', $text);
        $this->assertStringContainsString('Ancienne sortie : Coucher *de* soleil', $text);
        $this->assertStringNotContainsString('Ancien départ', $text);
    }

    public function test_modification_claims_no_difference_when_there_is_none_or_when_it_is_unknown(): void
    {
        foreach ([null, BookingSnapshot::of($this->booking->getKey())] as $before) {
            $text = $this->text(new BookingModifiedNotification($this->booking->fresh(), $before));

            $this->assertStringContainsString('Départ : jeudi 24 décembre 2026 à 10:30', $text);
            $this->assertStringContainsString('Billets : 2 × Adulte', $text);
            $this->assertDoesNotMatchRegularExpression('/Ancien|Nouve/', $text);
        }
    }

    public function test_modification_after_the_departure_gives_no_arrival_time(): void
    {
        $this->travelTo('2026-12-24 16:00:00');

        $this->assertStringNotContainsString('Soyez au quai', $this->text(new BookingModifiedNotification($this->booking)));
    }

    public function test_modification_queued_before_the_deploy_still_leaves(): void
    {
        $serialized = serialize(new BookingModifiedNotification($this->booking));
        $this->assertStringNotContainsString('before', $serialized);
        $this->assertStringNotContainsString('isAboutTripTime', $serialized);

        $this->assertStringContainsString('Départ : jeudi 24 décembre', $this->text(unserialize($serialized)));
    }

    public function test_modification_queued_before_the_deploy_still_gives_what_changed(): void
    {
        $before = BookingSnapshot::of($this->booking->getKey());
        $this->booking->update(['trip_id' => $this->trip('2026-12-26 19:00:00')->getKey()]);
        $serialized = serialize(new BookingModifiedNotification($this->booking->fresh(), $before));
        $snapshot = serialize($before);
        // Jobs of the previous version have a snapshot of four properties, without `isCancelled`.
        $oldSnapshot = str_replace([':5:{', 's:11:"isCancelled";b:0;'], [':4:{', ''], $snapshot);
        $this->assertNotSame($snapshot, $oldSnapshot);

        $text = $this->text(unserialize(str_replace($snapshot, $oldSnapshot, $serialized)));

        $this->assertStringContainsString('Nouveau départ : samedi 26 décembre', $text);
        $this->assertStringContainsString('Ancien départ : jeudi 24 décembre', $text);
    }

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('cancellationMails')]
    public function test_cancellation_removes_the_event_from_the_calendar_and_a_return_puts_it_back(Closure $makeNotification): void
    {
        $confirmed = $this->calendar(new BookingConfirmationNotification($this->booking));
        $this->travel(1)->minutes();
        app(BookingLifecycle::class)->cancelAllWithTrip(Voyage::factory()->forTrip($this->booking->trip)->create());
        $cancelled = $this->calendar($makeNotification($this->booking->fresh()));
        $this->travel(1)->minutes();
        $this->booking->fresh()->restore();
        $returned = $this->calendar(new BookingReactivationNotification($this->booking->fresh()));

        $this->assertSame(['PUBLISH', 'CONFIRMED'], [$confirmed['METHOD'], $confirmed['STATUS']]);
        $this->assertSame(['CANCEL', 'CANCELLED'], [$cancelled['METHOD'], $cancelled['STATUS']]);
        $this->assertSame(['PUBLISH', 'CONFIRMED'], [$returned['METHOD'], $returned['STATUS']]);
        $this->assertCount(1, array_unique(array_column([$confirmed, $cancelled, $returned], 'UID')));
        $this->assertCount(1, array_unique(array_column([$confirmed, $cancelled, $returned], 'ORGANIZER')));
        $this->assertGreaterThan((int) $confirmed['SEQUENCE'], (int) $cancelled['SEQUENCE']);
        $this->assertGreaterThan((int) $cancelled['SEQUENCE'], (int) $returned['SEQUENCE']);
        $this->assertStringContainsString('method=CANCEL', $cancelled['type']);
        $this->assertStringContainsString('method=PUBLISH', $returned['type']);
    }

    /**
     * @return array<string, array{Closure(Booking): BaseNotification}>
     */
    public static function cancellationMails(): array
    {
        return [
            'by the guest' => [static function (Booking $booking): BookingCancellationNotification {
                $booking->forceFill(['cancelled_by' => BookingCancelledBy::Customer, 'cancelled_by_voyage_id' => null])->save();

                return new BookingCancellationNotification($booking);
            }],
            'with the trip' => [static fn (Booking $booking) => new TripCancellationNotification($booking)],
        ];
    }

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('mailsThatALateTryMakesFalse')]
    public function test_a_late_mail_does_not_contradict_what_happened_since(Closure $makeNotification, bool $isCancelledSince): void
    {
        $notification = $makeNotification($this->booking->load('bookingTickets.ticketType'));
        if ($isCancelledSince) {
            $this->booking->delete();
        }

        Notification::sendNow((new AnonymousNotifiable)->route('mail', self::EMAIL), $notification);

        $this->assertCount(0, Mail::mailer()->getSymfonyTransport()->messages());
    }

    /**
     * @return array<string, array{Closure(Booking): BaseNotification, bool}>
     */
    public static function mailsThatALateTryMakesFalse(): array
    {
        return [
            'confirmation of a cancelled booking' => [static fn (Booking $booking) => new BookingConfirmationNotification($booking), true],
            'modification of a cancelled booking' => [static fn (Booking $booking) => new BookingModifiedNotification($booking), true],
            'cancellation of an active booking' => [static fn (Booking $booking) => new BookingCancellationNotification($booking), false],
        ];
    }

    private function trip(string $departure): Trip
    {
        return Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => $departure]);
    }

    private function addTickets(TicketType $type, int $count): void
    {
        BookingTicket::factory()->count($count)->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => $type->getKey(),
        ]);
    }

    private function text(BaseNotification $notification): string
    {
        return (string) $this->send($notification, 'fr')->getTextBody();
    }

    /**
     * The properties of the attached calendar file, and the content type of the attachment.
     *
     * @return array<string, string>
     */
    private function calendar(BaseNotification $notification): array
    {
        $attachment = array_values($this->send($notification, 'fr')->getAttachments())[0];
        $lines = explode("\r\n", str_replace("\r\n ", '', $attachment->getBody()));
        $properties = ['type' => $attachment->getPreparedHeaders()->get('Content-Type')->getBodyAsString()];

        foreach (array_filter($lines) as $line) {
            [$name, $value] = explode(':', $line, 2);
            $properties[explode(';', $name)[0]] ??= $value;
        }

        return $properties;
    }

    private function send(BaseNotification $notification, string $locale): Email
    {
        Mail::mailer()->getSymfonyTransport()->flush();
        if (isset($notification->booking)) {
            $notification->booking->load('bookingTickets.ticketType');
        }
        Notification::sendNow((new AnonymousNotifiable)->route('mail', self::EMAIL), $notification->locale($locale));

        return $this->sentMail();
    }

    private function sentMail(): Email
    {
        return Mail::mailer()->getSymfonyTransport()->messages()->sole()->getOriginalMessage();
    }
}
