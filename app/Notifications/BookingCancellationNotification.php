<?php

namespace App\Notifications;

use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Support\BookingMailActions;
use App\Support\BookingMailFormatter;
use App\Support\Calendar\BookingIcsGenerator;
use App\Support\ProgramTimezone;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueueAfterCommit;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * The guest or staff cancelled the booking, and not the trip: see {@see TripCancellationNotification}. The email
 * says which of the two did.
 */
class BookingCancellationNotification extends Notification implements ShouldQueueAfterCommit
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
     * Read when the email leaves: staff may have brought the booking back since. A guest who cancelled gets
     * their receipt even late.
     */
    public function shouldSend(object $notifiable, string $channel): bool
    {
        $booking = $this->booking->fresh();

        if ($booking?->trashed() !== true) {
            return false;
        }

        return $booking->cancelled_by !== BookingCancelledBy::Staff
            || (! $booking->isCancelledWithTrip() && $booking->isAwaitingDeparture());
    }

    public function toMail(object $notifiable): MailMessage
    {
        $locale = app()->getLocale();
        $program = $this->booking->program;
        $programName = $program->name ?? __('Program');
        $isByStaff = $this->booking->cancelled_by === BookingCancelledBy::Staff;
        $departure = $this->booking->trip?->scheduled_departure_at;
        $departureLabel = ProgramTimezone::formatDeparture(
            $departure,
            $locale,
            $program,
        );
        $productName = $this->booking->trip?->product?->name;
        $ticketSummary = BookingMailFormatter::formatTicketSummary($this->booking);

        $message = (new MailMessage)
            ->subject($isByStaff && $departure !== null
                ? __('Votre réservation du :date à :time est annulée', [
                    'date' => ProgramTimezone::formatDay($departure, $locale, $program),
                    'time' => ProgramTimezone::formatTime($departure, $locale, $program),
                ])
                : __('Annulation confirmée — :program', ['program' => $programName]))
            ->greeting(BookingMailFormatter::greeting($this->booking->contact_name))
            ->line($isByStaff
                ? BookingMailFormatter::literalLine("L'équipe de :program a annulé votre réservation.", ['program' => $programName])
                : BookingMailFormatter::literalLine('Votre réservation pour :program a été annulée.', ['program' => $programName]))
            ->line(__('Référence de réservation : :id', ['id' => $this->booking->getKey()]));

        if ($productName !== null && $productName !== '') {
            $message->line(BookingMailFormatter::literalLine('Sortie : :product', ['product' => $productName]));
        }

        $message
            ->line(__('Départ : :departure', ['departure' => $departureLabel]))
            ->line(BookingMailFormatter::literalLine('Billets : :summary', ['summary' => $ticketSummary]));

        app(BookingIcsGenerator::class)->attachTo($message, $this->booking)
            ->line(__('Cette sortie est dans votre agenda ? Ouvrez le fichier joint pour la retirer, ou supprimez-la vous-même.'));

        if ($isByStaff) {
            $message->action(__('Voir les autres sorties'), BookingMailActions::otherTripsUrl($program));

            if (trim((string) $program?->email_signature) !== '') {
                $message->line(__("Une question ? Adressez-vous à l'équipe ci-dessous."));
            }
        }

        return $message->salutation(BookingMailFormatter::formatSalutation($program));
    }
}
