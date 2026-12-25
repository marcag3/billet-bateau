<?php

namespace App\Support;

use Sentry\Breadcrumb;
use Sentry\Event;
use Sentry\Stacktrace;
use Throwable;

/**
 * Removes the tokens of emailed links from the errors and the traces sent to Sentry.
 *
 * The SDK copies the address of the page in many places (request, referrer, breadcrumbs, messages, spans),
 * so tokens are recognized by their shape wherever they are. `resources/js/sentry.ts` does the same in the browser.
 */
final class SentryEventScrubber
{
    private const string FILTERED = '[Filtered]';

    /** Longer than a commit hash. */
    private const string TOKEN = '/[A-Za-z0-9]{64,}/';

    /** Also matches in an address that is itself a parameter of another one (`?redirect=%2F…%3Ftoken%3D…`). */
    private const string SECRET_QUERY_PARAMETER = '/((?:^|[?&]|%3F|%26)(?:token|email)(?:=|%3D))[^&#\s"\'<>]+/i';

    public static function scrub(Event $event): Event
    {
        $event->setRequest(self::withoutTokens($event->getRequest()));
        $event->setExtra(self::withoutTokens($event->getExtra()));
        $event->setTags(self::withoutTokens($event->getTags()));
        $event->setTransaction(self::withoutTokens($event->getTransaction()));
        $event->setBreadcrumb(array_map(self::scrubBreadcrumb(...), $event->getBreadcrumbs()));

        foreach ($event->getContexts() as $name => $context) {
            $event->setContext($name, self::withoutTokens($context));
        }

        if ($event->getMessage() !== null) {
            $event->setMessage(
                self::withoutTokens($event->getMessage()),
                self::withoutTokens($event->getMessageParams()),
                self::withoutTokens($event->getMessageFormatted()),
            );
        }

        foreach ($event->getExceptions() as $exception) {
            $exception->setValue(self::withoutTokens($exception->getValue()));
            self::scrubStacktrace($exception->getStacktrace());
        }

        self::scrubStacktrace($event->getStacktrace());

        foreach ($event->getSpans() as $span) {
            $span->setDescription(self::withoutTokens($span->getDescription()));
            $span->setData(self::withoutTokens($span->getData()));
            $span->setTags(self::withoutTokens($span->getTags()));
        }

        return $event;
    }

    private static function scrubBreadcrumb(Breadcrumb $breadcrumb): Breadcrumb
    {
        if ($breadcrumb->getMessage() !== null) {
            $breadcrumb = $breadcrumb->withMessage(self::withoutTokens($breadcrumb->getMessage()));
        }

        foreach ($breadcrumb->getMetadata() as $name => $value) {
            $breadcrumb = $breadcrumb->withMetadata((string) $name, self::withoutTokens([$name => $value])[$name]);
        }

        return $breadcrumb;
    }

    /**
     * The arguments of the calls, which PHP records unless `zend.exception_ignore_args` is on.
     */
    private static function scrubStacktrace(?Stacktrace $stacktrace): void
    {
        foreach ($stacktrace?->getFrames() ?? [] as $frame) {
            $frame->setVars(self::withoutTokens($frame->getVars()));
        }
    }

    /**
     * @template TValue
     *
     * @param  TValue  $value
     * @return (TValue is string ? string : (TValue is array ? TValue : mixed))
     */
    private static function withoutTokens(mixed $value): mixed
    {
        if (is_string($value)) {
            return preg_replace([self::SECRET_QUERY_PARAMETER, self::TOKEN], ['$1'.self::FILTERED, self::FILTERED], $value)
                ?? self::FILTERED;
        }

        if (is_object($value)) {
            return self::withoutTokens(self::asSent($value));
        }

        if (! is_array($value)) {
            return $value;
        }

        foreach ($value as $key => $item) {
            $value[$key] = $key === 'token' && $item !== null ? self::FILTERED : self::withoutTokens($item);
        }

        return $value;
    }

    /**
     * What the SDK would send of an object, such as a model in the context of a log.
     */
    private static function asSent(object $value): mixed
    {
        try {
            return json_decode(json_encode($value, JSON_THROW_ON_ERROR), true, flags: JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return self::FILTERED;
        }
    }
}
