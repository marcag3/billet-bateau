<?php

declare(strict_types=1);

namespace App\Support;

/**
 * For an email that still helps hours later, when the mail server is down: about 6 hours in all. The others keep the few
 * tries of the worker, or stop at a time of their own.
 */
final class MailRetries
{
    public const int TRIES = 10;

    /** In seconds. The last one repeats. */
    public const array BACKOFF = [30, 120, 600, 1_800, 3_600];
}
