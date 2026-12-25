<?php

namespace App\Notifications;

use App\Models\Booking;
use App\Support\ArrivalDeadline;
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
            ->greeting(__('Bonjour :name,', ['name' => $this->booking->contact_name]))
            ->line(__('Merci pour votre réservation pour :program.', ['program' => $programName]))
            ->line(__('Référence de réservation : :id', ['id' => $this->booking->getKey()]));

        if ($productName !== null && $productName !== '') {
            $message->line(__('Sortie : :product', ['product' => $productName]));
        }

        $message->line(__('Départ : :departure', ['departure' => $departureLabel]));

        if ($departure !== null) {
            $message->line(ArrivalDeadline::mailLine($departure, $locale, $this->booking->program));
        }

        $message
            ->lines(ProgramAddress::mailLines($this->booking->program))
            ->line(__('Billets : :summary', ['summary' => $ticketSummary]));

        if (! BookingMailFormatter::isFree($this->booking)) {
            $message->line(__('Rien à payer maintenant : le paiement se fait sur place.'));
        }

        if ($productDescription !== '') {
            $message->line($productDescription);
        }

        $ics = app(BookingIcsGenerator::class)->generate($this->booking);
        if ($ics !== null) {
            $message->attachData($ics, 'reservation.ics', [
                'mime' => 'text/calendar',
                'charset' => 'utf-8',
            ]);
        }

        $plainCancelToken = $this->booking->plainCancelToken();
        if ($plainCancelToken !== null && $plainCancelToken !== '') {
            $message
                ->line(__('Pour annuler votre réservation, utilisez le bouton ci-dessous.'))
                ->action(
                    __('Annuler la réservation'),
                    url('/bookings/cancel/'.$plainCancelToken),
                );
        }

        return $message
            ->salutation(BookingMailFormatter::formatSalutation($this->booking->program?->email_signature));
    }
}
