<?php

namespace App\Notifications\Concerns;

use App\Models\Booking;
use App\Support\AppLocale;
use App\Support\BookingMailActions;
use Illuminate\Contracts\Database\ModelIdentifier;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Support\Traits\Localizable;

/**
 * An email that the guest must get even when its program is deleted while it waits: their trip is cancelled all the same.
 * It reads the booking when it leaves, as long as there is one. Otherwise it is the letter written with the cancellation.
 *
 * The letter names the guest, so the job must be encrypted (`ShouldBeEncrypted`). A failed one is deleted after a week.
 */
trait OutlivesItsBooking
{
    use Localizable;
    use QueuedBookingMail;

    /** Null once it is deleted. */
    public ?Booking $booking;

    /** Private, so that Telescope leaves it out. Null in a job queued before letters existed. */
    private ?MailMessage $letter = null;

    /**
     * Under the locks of the cancellation when there are some: the letter is written now.
     */
    public function __construct(Booking $booking)
    {
        $this->letter = $this->withLocale(AppLocale::normalize($booking->contact_locale), fn (): MailMessage => $this->write($booking));
        // What the letter loaded would be loaded again with the job.
        $this->booking = $booking->withoutRelations();
    }

    /**
     * What the email says of this booking.
     */
    abstract protected function write(Booking $booking): MailMessage;

    /**
     * Read when the email leaves: staff may have brought the booking back since.
     */
    abstract protected function isStillTrue(Booking $booking): bool;

    public function shouldSend(object $notifiable, string $channel): bool
    {
        $this->booking = $this->booking?->fresh();

        return $this->booking === null ? $this->letter !== null : $this->isStillTrue($this->booking);
    }

    public function toMail(object $notifiable): MailMessage
    {
        if ($this->booking !== null) {
            return $this->write($this->booking);
        }

        // The page of the program is gone too.
        if ($this->letter->actionUrl !== null) {
            $this->letter->actionUrl = BookingMailActions::otherTripsUrl(null);
        }

        return $this->letter;
    }

    /**
     * @param  ModelIdentifier  $value
     */
    public function restoreModel($value): ?Model
    {
        try {
            return parent::restoreModel($value);
        } catch (ModelNotFoundException) {
            return null;
        }
    }
}
