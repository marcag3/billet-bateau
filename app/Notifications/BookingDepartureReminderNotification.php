<?php

namespace App\Notifications;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Support\ArrivalDeadline;
use App\Support\BookingMailActions;
use App\Support\BookingMailFormatter;
use App\Support\ProgramAddress;
use App\Support\ProgramTimezone;
use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class BookingDepartureReminderNotification extends Notification
{
    use Queueable;

    public function __construct(
        public Booking $booking,
        public DepartureReminder $reminder,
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
            ->subject($this->reminder === DepartureReminder::Morning
                ? __("C'est aujourd'hui — votre sortie avec :program", ['program' => $programName])
                : __('Rappel — votre réservation pour :program', ['program' => $programName]))
            ->greeting(BookingMailFormatter::greeting($this->booking->contact_name))
            ->line($this->reminder === DepartureReminder::Morning
                ? BookingMailFormatter::literalLine("Votre sortie avec :program est aujourd'hui.", ['program' => $programName])
                : BookingMailFormatter::literalLine('Votre sortie avec :program approche.', ['program' => $programName]))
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

        return BookingMailActions::addTo($message, $this->booking, asksAttendance: true)
            ->salutation(BookingMailFormatter::formatSalutation($this->booking->program));
    }
}
