<?php

namespace App\Notifications\Concerns;

use App\Models\Booking;
use App\Support\BookingMailActions;
use Illuminate\Contracts\Database\ModelIdentifier;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Support\Traits\Localizable;
use Throwable;

/**
 * An email that the guest must get even when its program is deleted while it waits: their trip is cancelled all the same.
 * It reads the booking when it leaves, as long as there is one. Otherwise it is the letter written with the cancellation.
 *
 * The letter names the guest, so it goes once the email has left or failed for good. It is not in the job, which a failure
 * keeps.
 */
trait OutlivesItsBooking
{
    use Localizable;
    use QueuedBookingMail;

    /** Null in a job queued before letters existed. */
    public ?string $letterKey = null;

    /**
     * What the email says of this booking.
     */
    abstract protected function write(Booking $booking): MailMessage;

    /**
     * Read when the email leaves: staff may have brought the booking back since.
     */
    abstract protected function isStillTrue(Booking $booking): bool;

    public function keepLetter(): void
    {
        $key = 'letter|'.Str::ulid();
        $letter = Crypt::encrypt($this->withLocale($this->locale, fn (): MailMessage => $this->write($this->booking)));
        $this->letterKey = $key;
        // Longer than all the tries.
        DB::afterCommit(static fn () => Cache::put($key, $letter, now()->addDay()));
        // What the letter loaded would be loaded again with the job.
        $this->booking = $this->booking->withoutRelations();
    }

    public function shouldSend(object $notifiable, string $channel): bool
    {
        $this->booking = $this->booking?->fresh();
        $isSent = $this->booking === null ? $this->letter() !== null : $this->isStillTrue($this->booking);

        if (! $isSent) {
            $this->forgetLetter();
        }

        return $isSent;
    }

    public function toMail(object $notifiable): MailMessage
    {
        if ($this->booking !== null) {
            return $this->write($this->booking);
        }

        $letter = $this->letter();

        // The page of the program is gone too.
        if ($letter->actionUrl !== null) {
            $letter->actionUrl = BookingMailActions::otherTripsUrl(null);
        }

        return $letter;
    }

    public function afterSending(): void
    {
        $this->forgetLetter();
    }

    public function failed(Throwable $exception): void
    {
        $this->forgetLetter();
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

    private function letter(): ?MailMessage
    {
        $letter = $this->letterKey === null ? null : Cache::get($this->letterKey);

        return is_string($letter) ? Crypt::decrypt($letter) : null;
    }

    private function forgetLetter(): void
    {
        if ($this->letterKey !== null) {
            Cache::forget($this->letterKey);
        }
    }
}
