<?php

namespace App\Notifications\Concerns;

use Illuminate\Bus\Queueable;

/**
 * An email about a booking that waits in the queue, and is tried again for about an hour and a half when the mail
 * server is down.
 */
trait QueuedBookingMail
{
    use Queueable;

    public int $tries = 5;

    /** @var list<int> */
    public array $backoff = [60, 300, 900, 3600];

    /**
     * @return array<int, string>
     */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }
}
