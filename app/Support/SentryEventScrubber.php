<?php

namespace App\Support;

use Sentry\Breadcrumb;
use Sentry\Event;
use Sentry\Stacktrace;

/**
 * Masks the secrets in every part of the errors and the traces sent to Sentry. `resources/js/sentry.ts` does the
 * same in the browser for the tokens of emailed links.
 */
final class SentryEventScrubber
{
    public static function scrub(Event $event): Event
    {
        $event->setRequest(SecretScrubber::scrub($event->getRequest()));
        $event->setExtra(SecretScrubber::scrub($event->getExtra()));
        $event->setTags(SecretScrubber::scrub($event->getTags()));
        $event->setTransaction(SecretScrubber::scrub($event->getTransaction()));
        $event->setBreadcrumb(array_map(self::scrubBreadcrumb(...), $event->getBreadcrumbs()));

        foreach ($event->getContexts() as $name => $context) {
            $event->setContext($name, SecretScrubber::scrub($context));
        }

        if ($event->getMessage() !== null) {
            $event->setMessage(
                SecretScrubber::scrub($event->getMessage()),
                SecretScrubber::scrub($event->getMessageParams()),
                SecretScrubber::scrub($event->getMessageFormatted()),
            );
        }

        foreach ($event->getExceptions() as $exception) {
            $exception->setValue(SecretScrubber::scrub($exception->getValue()));
            self::scrubStacktrace($exception->getStacktrace());
        }

        self::scrubStacktrace($event->getStacktrace());

        foreach ($event->getSpans() as $span) {
            $span->setDescription(SecretScrubber::scrub($span->getDescription()));
            $span->setData(SecretScrubber::scrub($span->getData()));
            $span->setTags(SecretScrubber::scrub($span->getTags()));
        }

        return $event;
    }

    private static function scrubBreadcrumb(Breadcrumb $breadcrumb): Breadcrumb
    {
        if ($breadcrumb->getMessage() !== null) {
            $breadcrumb = $breadcrumb->withMessage(SecretScrubber::scrub($breadcrumb->getMessage()));
        }

        foreach ($breadcrumb->getMetadata() as $name => $value) {
            $breadcrumb = $breadcrumb->withMetadata((string) $name, SecretScrubber::scrub([$name => $value])[$name]);
        }

        return $breadcrumb;
    }

    /**
     * The arguments of the calls, which PHP records unless `zend.exception_ignore_args` is on.
     */
    private static function scrubStacktrace(?Stacktrace $stacktrace): void
    {
        foreach ($stacktrace?->getFrames() ?? [] as $frame) {
            $frame->setVars(SecretScrubber::scrub($frame->getVars()));
        }
    }
}
