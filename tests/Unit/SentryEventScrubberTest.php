<?php

namespace Tests\Unit;

use App\Support\SentryEventScrubber;
use PHPUnit\Framework\TestCase;
use Sentry\Event;

class SentryEventScrubberTest extends TestCase
{
    public function test_removes_the_token_of_an_emailed_link(): void
    {
        $event = Event::createEvent();
        $event->setRequest(['url' => 'https://example.com', 'data' => ['token' => 'secret', 'email' => 'a@example.com']]);

        $this->assertSame(
            ['url' => 'https://example.com', 'data' => ['token' => '[Filtered]', 'email' => 'a@example.com']],
            SentryEventScrubber::scrub($event)->getRequest(),
        );
    }
}
