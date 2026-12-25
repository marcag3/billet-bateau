<?php

namespace App\Notifications;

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
 * Staff cancelled the trip. When only the booking is cancelled, its guest gets {@see BookingCancellationNotification}.
 */
class TripCancellationNotification extends Notification implements ShouldQueueAfterCommit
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
     * Read when the email leaves: after a late try, the trip may have been restored since.
     */
    public function shouldSend(object $notifiable, string $channel): bool
    {
        return $this->booking->fresh()?->isCancelledWithTrip() === true;
    }

    public function toMail(object $notifiable): MailMessage
    {
        $locale = app()->getLocale();
        $program = $this->booking->program;
        $programName = $program->name ?? __('Program');
        $departure = $this->booking->trip?->scheduled_departure_at;
        $productName = $this->booking->trip?->product?->name;
        $reason = $this->booking->cancelledByVoyage?->cancellation_reason;

        $message = (new MailMessage)
            ->subject($departure === null
                ? __('Votre sortie avec :program est annulée', ['program' => $programName])
                : __('Votre sortie du :date à :time est annulée', [
                    'date' => ProgramTimezone::formatDay($departure, $locale, $program),
                    'time' => ProgramTimezone::formatTime($departure, $locale, $program),
                ]))
            ->greeting(BookingMailFormatter::greeting($this->booking->contact_name))
            ->line(BookingMailFormatter::literalLine("Votre sortie avec :program n'aura pas lieu : l'équipe a dû l'annuler.", ['program' => $programName]));

        if ($reason !== null) {
            $message->line(BookingMailFormatter::literalLine('Motif : :text', ['text' => $reason]));
        }

        $message
            ->line(__("Votre réservation est annulée aussi. Vous n'avez rien à faire."))
            ->line(__('Référence de réservation : :id', ['id' => $this->booking->getKey()]));

        if ($productName !== null && $productName !== '') {
            $message->line(BookingMailFormatter::literalLine('Sortie : :product', ['product' => $productName]));
        }

        app(BookingIcsGenerator::class)->attachTo($message, $this->booking)
            ->line(__('Départ : :departure', ['departure' => ProgramTimezone::formatDeparture($departure, $locale, $program)]))
            ->line(BookingMailFormatter::literalLine('Billets : :summary', ['summary' => BookingMailFormatter::formatTicketSummary($this->booking)]))
            ->line(__('Cette sortie est dans votre agenda ? Ouvrez le fichier joint pour la retirer, ou supprimez-la vous-même.'))
            ->action(__('Voir les autres sorties'), BookingMailActions::otherTripsUrl($program));

        if (trim((string) $program?->email_signature) !== '') {
            $message->line(__("Une question ? Adressez-vous à l'équipe ci-dessous."));
        }

        return $message->salutation(BookingMailFormatter::formatSalutation($program));
    }
}
