<?php

namespace Tests\Unit;

use App\Support\SentryEventScrubber;
use PHPUnit\Framework\TestCase;
use RuntimeException;
use Sentry\Event;
use Sentry\ExceptionDataBag;
use Sentry\Frame;
use Sentry\Stacktrace;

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

    public function test_removes_the_token_from_the_arguments_of_the_calls(): void
    {
        $token = str_repeat('a1', 32);
        $frame = new Frame('show', 'Controller.php', 12, vars: ['link' => "https://example.com/invite/{$token}"]);
        $event = Event::createEvent();
        $event->setExceptions([new ExceptionDataBag(new RuntimeException, new Stacktrace([$frame]))]);

        SentryEventScrubber::scrub($event);

        $this->assertSame(['link' => 'https://example.com/invite/[Filtered]'], $frame->getVars());
    }

    public function test_keeps_a_commit_hash_and_removes_what_cannot_be_read(): void
    {
        $commit = str_repeat('a1', 20);
        $event = Event::createEvent();
        $event->setExtra(['commit' => $commit, 'broken' => (object) ['bytes' => "\xB1"]]);

        $this->assertSame(
            ['commit' => $commit, 'broken' => '[Filtered]'],
            SentryEventScrubber::scrub($event)->getExtra(),
        );
    }

    public function test_removes_the_access_key_from_the_signed_address_of_an_upload(): void
    {
        $signature = str_repeat('0f', 32);
        $event = Event::createEvent();
        $event->setExtra(['target' => "https://storage.example.com/app/a.jpg?X-Amz-Credential=AKIAEXAMPLE%2F20261227&X-Amz-Expires=900&X-Amz-Signature={$signature}"]);

        $this->assertSame(
            ['target' => 'https://storage.example.com/app/a.jpg?X-Amz-Credential=[Filtered]&X-Amz-Expires=[Filtered]&X-Amz-Signature=[Filtered]'],
            SentryEventScrubber::scrub($event)->getExtra(),
        );
    }
}
