<?php

namespace App\Notifications;

use App\Models\Booking;
use App\Notifications\Concerns\QueuedBookingMail;
use App\Support\BookingMail;
use App\Support\BookingMailFormatter;
use App\Support\Bookings\BookingSnapshot;
use Illuminate\Contracts\Queue\ShouldQueueAfterCommit;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class BookingModifiedNotification extends Notification implements ShouldQueueAfterCommit
{
    use QueuedBookingMail;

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
     * Read when the email leaves: a late try must not announce a booking that was cancelled since.
     */
    public function shouldSend(object $notifiable, string $channel): bool
    {
        $booking = $this->booking->fresh();

        return $booking?->trashed() === false && (! $this->isAboutTripTime || $booking->isAwaitingDeparture());
    }

    public function toMail(object $notifiable): MailMessage
    {
        $mail = new BookingMail($this->booking);

        return $mail->modified(
            __('Réservation mise à jour — :program', ['program' => $mail->programName]),
            BookingMailFormatter::literalLine('Votre réservation pour :program a été mise à jour.', ['program' => $mail->programName]),
            $this->before,
        );
    }
}
