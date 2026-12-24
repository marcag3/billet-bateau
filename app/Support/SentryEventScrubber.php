<?php

namespace App\Support;

use Sentry\Event;

/**
 * Removes the tokens of emailed links from the request body Sentry attaches to an error.
 */
final class SentryEventScrubber
{
    public static function scrub(Event $event): Event
    {
        $request = $event->getRequest();

        if (is_array($request['data'] ?? null) && array_key_exists('token', $request['data'])) {
            $request['data']['token'] = '[Filtered]';
            $event->setRequest($request);
        }

        return $event;
    }
}
