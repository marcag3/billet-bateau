<?php

namespace App\Notifications;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Notifications\Concerns\QueuedBookingMail;
use App\Support\BookingMail;
use App\Support\BookingMailFormatter;
use App\Support\Bookings\GuestBookingRights;
use App\Support\DepartureReminderSchedule;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class BookingDepartureReminderNotification extends Notification implements ShouldQueue
{
    use QueuedBookingMail;

    /** When the booking was marked as reminded. A booking that moves loses its mark, and may get another one. */
    private ?string $markedAt;

    public function __construct(
        public Booking $booking,
        public DepartureReminder $reminder,
    ) {
        $this->markedAt = $this->markOf($booking);
    }

    /**
     * Read when the email leaves: the booking may have been cancelled or moved since, its guest may have boarded, or the
     * time may have passed.
     */
    public function shouldSend(object $notifiable, string $channel): bool
    {
        $booking = $this->booking->fresh();

        return $booking?->trashed() === false
            && $this->markOf($booking) === $this->markedAt
            && DepartureReminderSchedule::isStillTime($this->reminder, $booking, now())
            && GuestBookingRights::blockReason($booking) === null;
    }

    /**
     * After the last try: the next run of the command queues it again, as long as it is time.
     */
    public function failed(): void
    {
        Booking::query()
            ->whereKey($this->booking->getKey())
            ->where($this->reminder->value, $this->markedAt)
            ->update([$this->reminder->value => null]);
    }

    private function markOf(Booking $booking): ?string
    {
        return $booking->getAttribute($this->reminder->value)?->toDateTimeString();
    }

    public function toMail(object $notifiable): MailMessage
    {
        $mail = new BookingMail($this->booking);

        return $this->reminder === DepartureReminder::Morning
            ? $mail->reminder(
                __("C'est aujourd'hui — votre sortie avec :program", ['program' => $mail->programName]),
                BookingMailFormatter::literalLine("Votre sortie avec :program est aujourd'hui.", ['program' => $mail->programName]),
            )
            : $mail->reminder(
                __('Rappel — votre réservation pour :program', ['program' => $mail->programName]),
                BookingMailFormatter::literalLine('Votre sortie avec :program approche.', ['program' => $mail->programName]),
            );
    }
}
