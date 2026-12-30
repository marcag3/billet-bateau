<?php

namespace App\Support;

use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Notifications\Concerns\KeepsLetter;
use App\Support\Bookings\BookingSnapshot;
use App\Support\Bookings\GuestBookingRights;
use App\Support\Calendar\BookingIcsGenerator;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Notification as Notifications;
use Illuminate\Support\HtmlString;

/**
 * An email to the guest of a booking: how it leaves, and how it describes the booking. A notification gives its
 * subject and its first lines to the method for the state of the booking, which adds the rest.
 *
 * A new line of the description goes in {@see self::details()}: every email about an active booking then has it. The
 * emails about a booking on hold or cancelled name the few details that they keep.
 *
 * It loads what it reads, so whoever sends an email has nothing to load.
 */
final class BookingMail
{
    /**
     * Whole rows: others read more of them from the same booking.
     *
     * @var list<string>
     */
    private const array RELATIONS = [
        'program',
        'trip.product.waterRoute',
        'bookingTickets.ticketType',
    ];

    /** The guest must recognize the booking before they confirm it. */
    private const array DETAILS_ON_HOLD = ['product', 'departure', 'tickets', 'total'];

    /** The guest has nothing left to prepare. */
    private const array DETAILS_ONCE_CANCELLED = ['reference', 'product', 'departure', 'tickets'];

    public readonly string $programName;

    public function __construct(private readonly Booking $booking)
    {
        $booking->loadMissing(self::RELATIONS);
        $this->programName = $booking->program->name ?? __('Program');
    }

    /**
     * In the language of the booking.
     *
     * @return bool False when the booking has no email address.
     */
    public static function send(Booking $booking, Notification $notification): bool
    {
        if (trim((string) $booking->contact_email) === '') {
            return false;
        }

        $notification->locale(AppLocale::normalize($booking->contact_locale));

        if ($notification instanceof KeepsLetter) {
            // Without it, the email still leaves as long as the booking is there.
            rescue(static fn () => $notification->keepLetter());
        }

        Notifications::route('mail', $booking->contact_email)->notify($notification);

        return true;
    }

    /**
     * Loads at once what the emails read, for a list whose emails are written right away, as reminders are, or a
     * cancellation ({@see KeepsLetter}). The queue reads each booking anew: before another email, this is useless.
     *
     * @param  Collection<int, Booking>  $bookings
     */
    public static function loadFor(Collection $bookings): void
    {
        $bookings->loadMissing(self::RELATIONS);
        GuestBookingRights::loadFor($bookings);
    }

    /**
     * Without what comes after the description: the button to confirm.
     */
    public function onHold(string $subject, HtmlString $intro): MailMessage
    {
        return $this->message($subject, [$intro], Arr::only($this->details(), self::DETAILS_ON_HOLD));
    }

    public function active(string $subject, HtmlString $intro): MailMessage
    {
        return BookingMailActions::addTo(
            $this->withCalendarFile($this->message($subject, [$intro], $this->details())),
            $this->booking,
        );
    }

    /**
     * Asks the guest whether they still come. They have the calendar file already.
     */
    public function reminder(string $subject, HtmlString $intro): MailMessage
    {
        return BookingMailActions::addTo(
            $this->message($subject, [$intro], $this->details()),
            $this->booking,
            asksAttendance: true,
        );
    }

    /**
     * Staff may correct a booking after the departure: the arrival time is then left out.
     *
     * @param  BookingSnapshot|null  $before  Null when unknown: the email then gives the current state only.
     */
    public function modified(string $subject, HtmlString $intro, ?BookingSnapshot $before): MailMessage
    {
        $details = $this->details($before);

        if ($this->booking->trip?->scheduled_departure_at->isFuture() !== true) {
            unset($details['arrival']);
        }

        return BookingMailActions::addTo(
            $this->withCalendarFile($this->message($subject, [$intro], $details)),
            $this->booking,
        );
    }

    /**
     * With the other trips to book, unless the guest cancelled by themselves.
     *
     * @param  list<HtmlString|string>  $intro
     */
    public function cancelled(string $subject, array $intro): MailMessage
    {
        $program = $this->booking->program;
        $message = $this
            ->withCalendarFile($this->message($subject, $intro, Arr::only($this->details(), self::DETAILS_ONCE_CANCELLED)))
            ->line(__('Cette sortie est dans votre agenda ? Ouvrez le fichier joint pour la retirer, ou supprimez-la vous-même.'));

        if ($this->booking->cancelled_by !== BookingCancelledBy::Staff) {
            return $message;
        }

        $message->action(__('Voir les autres sorties'), BookingMailActions::otherTripsUrl($program));

        return trim((string) $program?->email_signature) === ''
            ? $message
            : $message->line(__("Une question ? Adressez-vous à l'équipe ci-dessous."));
    }

    /**
     * For a subject, null without a departure.
     *
     * @return array{date: string, time: string}|null
     */
    public function departureDayAndTime(): ?array
    {
        $departure = $this->booking->trip?->scheduled_departure_at;
        $locale = app()->getLocale();

        return $departure === null ? null : [
            'date' => ProgramTimezone::formatDay($departure, $locale, $this->booking->program),
            'time' => ProgramTimezone::formatTime($departure, $locale, $this->booking->program),
        ];
    }

    /**
     * The description of the booking, in order.
     *
     * @return array<string, list<HtmlString|string>>
     */
    private function details(?BookingSnapshot $before = null): array
    {
        $locale = app()->getLocale();
        $program = $this->booking->program;
        $product = $this->booking->trip?->product;
        $departure = $this->booking->trip?->scheduled_departure_at;
        $departureLabel = ProgramTimezone::formatDeparture($departure, $locale, $program);
        $productName = (string) $product?->name;
        $productDescription = trim((string) $product?->description);
        $ticketSummary = BookingMailFormatter::formatTicketSummary($this->booking);

        return [
            'reference' => [__('Référence de réservation : :id', ['id' => $this->booking->getKey()])],
            'product' => match (true) {
                $productName === '' => [],
                $before?->hasOtherProductThan($this->booking) === true => [
                    $this->highlighted('Nouvelle sortie : :text', $productName),
                    BookingMailFormatter::literalLine('Ancienne sortie : :text', ['text' => (string) $before->productName]),
                ],
                default => [BookingMailFormatter::literalLine('Sortie : :product', ['product' => $productName])],
            },
            'departure' => $before?->hasOtherDepartureThan($this->booking)
                ? [
                    $this->highlighted('Nouveau départ : :text', $departureLabel),
                    BookingMailFormatter::literalLine(
                        'Ancien départ : :text',
                        ['text' => ProgramTimezone::formatDeparture($before->departure, $locale, $program)],
                    ),
                ]
                : [__('Départ : :departure', ['departure' => $departureLabel])],
            'arrival' => $departure === null ? [] : [ArrivalDeadline::mailLine($departure, $locale, $program)],
            'address' => ProgramAddress::mailLines($program),
            'tickets' => $before?->hasOtherTicketsThan($this->booking)
                ? [
                    $this->highlighted('Nouveaux billets : :text', $ticketSummary),
                    BookingMailFormatter::literalLine('Anciens billets : :text', ['text' => $before->ticketSummary]),
                ]
                : [BookingMailFormatter::literalLine('Billets : :summary', ['summary' => $ticketSummary])],
            'total' => BookingMailFormatter::totalLines($this->booking),
            'productDescription' => $productDescription === '' ? [] : [BookingMailFormatter::literalText($productDescription)],
        ];
    }

    /**
     * @param  list<HtmlString|string>  $intro
     * @param  array<string, list<HtmlString|string>>  $details
     */
    private function message(string $subject, array $intro, array $details): MailMessage
    {
        return (new MailMessage)
            ->subject($subject)
            ->greeting(BookingMailFormatter::greeting($this->booking->contact_name))
            ->lines([...$intro, ...Arr::flatten($details)])
            ->salutation(BookingMailFormatter::formatSalutation($this->booking->program));
    }

    private function withCalendarFile(MailMessage $message): MailMessage
    {
        return app(BookingIcsGenerator::class)->attachTo($message, $this->booking);
    }

    private function highlighted(string $key, string $text): HtmlString
    {
        return new HtmlString('<strong>'.BookingMailFormatter::literalLine($key, ['text' => $text]).'</strong>');
    }
}
