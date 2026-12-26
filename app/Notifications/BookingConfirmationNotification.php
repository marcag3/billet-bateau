<?php

namespace App\Notifications;

use App\Models\Booking;
use App\Support\ArrivalDeadline;
use App\Support\BookingMailActions;
use App\Support\BookingMailFormatter;
use App\Support\Calendar\BookingIcsGenerator;
use App\Support\ProgramAddress;
use App\Support\ProgramTimezone;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueueAfterCommit;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class BookingConfirmationNotification extends Notification implements ShouldQueueAfterCommit
{
    use Queueable;

    public int $tries = 5;

    /** @var list<int> */
    public array $backoff = [60, 300, 900, 3600];

    public function __construct(
        public Booking $booking,
    ) {}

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
        return $this->booking->fresh()?->trashed() === false;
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
        $productDescription = trim((string) ($this->booking->trip->product->description ?? ''));
        $ticketSummary = BookingMailFormatter::formatTicketSummary($this->booking);

        $message = (new MailMessage)
            ->subject(__('Confirmation de réservation — :program', ['program' => $programName]))
            ->greeting(BookingMailFormatter::greeting($this->booking->contact_name))
            ->line(BookingMailFormatter::literalLine('Merci pour votre réservation pour :program.', ['program' => $programName]))
            ->line(__('Référence de réservation : :id', ['id' => $this->booking->getKey()]));

        if ($productName !== null && $productName !== '') {
            $message->line(BookingMailFormatter::literalLine('Sortie : :product', ['product' => $productName]));
        }

        $message->line(__('Départ : :departure', ['departure' => $departureLabel]));

        if ($departure !== null) {
            $message->line(ArrivalDeadline::mailLine($departure, $locale, $this->booking->program));
        }

        $message
            ->lines(ProgramAddress::mailLines($this->booking->program))
            ->line(BookingMailFormatter::literalLine('Billets : :summary', ['summary' => $ticketSummary]))
            ->lines(BookingMailFormatter::totalLines($this->booking));

        if ($productDescription !== '') {
            $message->line(BookingMailFormatter::literalText($productDescription));
        }

        app(BookingIcsGenerator::class)->attachTo($message, $this->booking);

        return BookingMailActions::addTo($message, $this->booking)
            ->salutation(BookingMailFormatter::formatSalutation($this->booking->program));
    }
}
