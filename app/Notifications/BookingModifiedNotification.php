<?php

namespace App\Notifications;

use App\Models\Booking;
use App\Support\ArrivalDeadline;
use App\Support\BookingMailActions;
use App\Support\BookingMailFormatter;
use App\Support\Bookings\BookingSnapshot;
use App\Support\Calendar\BookingIcsGenerator;
use App\Support\ProgramAddress;
use App\Support\ProgramTimezone;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueueAfterCommit;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use Illuminate\Support\HtmlString;

class BookingModifiedNotification extends Notification implements ShouldQueueAfterCommit
{
    use Queueable;

    public int $tries = 5;

    /** @var list<int> */
    public array $backoff = [60, 300, 900, 3600];

    /** Not promoted: a job queued before this property existed leaves it out, and needs the default. */
    public ?BookingSnapshot $before = null;

    /** Not promoted either, for the same reason. */
    public bool $isAboutTripTime = false;

    /**
     * @param  BookingSnapshot|null  $before  Null when unknown: the email then gives the current state only.
     * @param  bool  $isAboutTripTime  Only the time of the trip changed: nobody needs to read it after the departure.
     */
    public function __construct(
        public Booking $booking,
        ?BookingSnapshot $before = null,
        bool $isAboutTripTime = false,
    ) {
        $this->before = $before;
        $this->isAboutTripTime = $isAboutTripTime;
    }

    /**
     * @return array<int, string>
     */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    /**
     * Read when the email leaves: a late try must not announce a booking that was cancelled since.
     */
    public function shouldSend(object $notifiable, string $channel): bool
    {
        $booking = $this->booking->fresh();

        return $booking?->trashed() === false && (! $this->isAboutTripTime || $booking->isAwaitingDeparture());
    }

    public function toMail(object $notifiable): MailMessage
    {
        $locale = app()->getLocale();
        $programName = $this->booking->program->name ?? __('Program');
        $departure = $this->booking->trip?->scheduled_departure_at;
        $departureLabel = ProgramTimezone::formatDeparture(
            $departure,
            $locale,
            $this->booking->program,
        );
        $productName = $this->booking->trip?->product?->name;
        $productDescription = trim((string) ($this->booking->trip?->product->description ?? ''));
        $ticketSummary = BookingMailFormatter::formatTicketSummary($this->booking);

        $message = (new MailMessage)
            ->subject(__('Réservation mise à jour — :program', ['program' => $programName]))
            ->greeting(BookingMailFormatter::greeting($this->booking->contact_name))
            ->line(BookingMailFormatter::literalLine('Votre réservation pour :program a été mise à jour.', ['program' => $programName]))
            ->line(__('Référence de réservation : :id', ['id' => $this->booking->getKey()]));

        if ($productName !== null && $productName !== '') {
            $message->lines($this->before?->hasOtherProductThan($this->booking)
                ? [
                    $this->highlighted('Nouvelle sortie : :text', $productName),
                    BookingMailFormatter::literalLine('Ancienne sortie : :text', ['text' => (string) $this->before->productName]),
                ]
                : [BookingMailFormatter::literalLine('Sortie : :product', ['product' => $productName])]);
        }

        $message->lines($this->before?->hasOtherDepartureThan($this->booking)
            ? [
                $this->highlighted('Nouveau départ : :text', $departureLabel),
                BookingMailFormatter::literalLine(
                    'Ancien départ : :text',
                    ['text' => ProgramTimezone::formatDeparture($this->before->departure, $locale, $this->booking->program)],
                ),
            ]
            : [__('Départ : :departure', ['departure' => $departureLabel])]);

        if ($departure?->isFuture()) {
            $message->line(ArrivalDeadline::mailLine($departure, $locale, $this->booking->program));
        }

        $message
            ->lines(ProgramAddress::mailLines($this->booking->program))
            ->lines($this->before?->hasOtherTicketsThan($this->booking)
                ? [
                    $this->highlighted('Nouveaux billets : :text', $ticketSummary),
                    BookingMailFormatter::literalLine('Anciens billets : :text', ['text' => $this->before->ticketSummary]),
                ]
                : [BookingMailFormatter::literalLine('Billets : :summary', ['summary' => $ticketSummary])])
            ->lines(BookingMailFormatter::totalLines($this->booking));

        if ($productDescription !== '') {
            $message->line(BookingMailFormatter::literalText($productDescription));
        }

        app(BookingIcsGenerator::class)->attachTo($message, $this->booking);

        return BookingMailActions::addTo($message, $this->booking)
            ->salutation(BookingMailFormatter::formatSalutation($this->booking->program));
    }

    private function highlighted(string $key, string $text): HtmlString
    {
        return new HtmlString('<strong>'.BookingMailFormatter::literalLine($key, ['text' => $text]).'</strong>');
    }
}
