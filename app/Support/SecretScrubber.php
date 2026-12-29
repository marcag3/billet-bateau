<?php

namespace App\Support;

use Throwable;

/**
 * Masks the passwords, tokens and cookies in what the app records about its errors, for Sentry and for Telescope.
 *
 * Fields are recognized by their name at any depth, so a new `…_token` or `…password` needs no change here.
 * Addresses are copied in many places (request, referrer, messages, queries), so the tokens of emailed links are
 * recognized by their shape wherever they are.
 *
 * The changes of an upload name guests: only what identifies them stays. The device keeps them after an error.
 */
final class SecretScrubber
{
    public const string FILTERED = '[Filtered]';

    private const string SECRET_FIELD = '/password|token|secret|cookie|authorization|php-auth-pw/i';

    /** Longer than a commit hash, and as long as a "remember me" token. */
    private const string TOKEN = '/[A-Za-z0-9]{60,}/';

    /** A failed query has its values in its message. */
    private const string PASSWORD_HASH = '/\$(?:2[abxy]|argon2id?)\$[A-Za-z0-9.\/+=,$]+/';

    /**
     * `code` and `state` come back from the Google sign-in, and `X-Amz-…` sign an upload. Also matches in an address
     * that is itself a parameter of another one (`?redirect=%2F…%3Ftoken%3D…`).
     */
    private const string SECRET_QUERY_PARAMETER = '/((?:^|[?&]|%3F|%26)(?:token|email|code|state|x-amz-[a-z\d-]+)(?:=|%3D))[^&#\s"\'<>]+/i';

    private const array IDENTIFIERS_OF_A_CHANGE = ['op_id' => true, 'tx_id' => true, 'op' => true, 'type' => true, 'id' => true];

    /**
     * @template TValue
     *
     * @param  TValue  $value
     * @return (TValue is string ? string : (TValue is array ? TValue : mixed))
     */
    public static function scrub(mixed $value): mixed
    {
        if (is_string($value)) {
            return preg_replace(
                [self::SECRET_QUERY_PARAMETER, self::PASSWORD_HASH, self::TOKEN],
                ['$1'.self::FILTERED, self::FILTERED, self::FILTERED],
                $value,
            ) ?? self::FILTERED;
        }

        if (is_object($value)) {
            return self::scrub(self::asRecorded($value));
        }

        if (! is_array($value)) {
            return $value;
        }

        if (is_array($value['crud'] ?? null)) {
            $value['crud'] = array_map(
                static fn (mixed $change): mixed => is_array($change) ? array_intersect_key($change, self::IDENTIFIERS_OF_A_CHANGE) : self::FILTERED,
                $value['crud'],
            );
        }

        $isOAuthReturn = isset($value['code'], $value['state']);

        foreach ($value as $key => $item) {
            $isSecret = preg_match(self::SECRET_FIELD, (string) $key) === 1
                || ($isOAuthReturn && in_array($key, ['code', 'state'], true));

            $value[$key] = $isSecret && $item !== null && ! is_bool($item) ? self::FILTERED : self::scrub($item);
        }

        return $value;
    }

    /**
     * What would be recorded of an object, such as a model in the context of a log.
     */
    private static function asRecorded(object $value): mixed
    {
        try {
            return json_decode(json_encode($value, JSON_THROW_ON_ERROR), true, flags: JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return self::FILTERED;
        }
    }
}
