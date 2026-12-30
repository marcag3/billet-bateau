<?php

namespace App\Notifications\Concerns;

/**
 * An email whose words are kept until it leaves: see {@see OutlivesItsBooking}.
 */
interface KeepsLetter
{
    /**
     * Call it before the email is queued, under the locks of the change when there are some.
     */
    public function keepLetter(): void;
}
