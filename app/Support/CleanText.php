<?php

namespace App\Support;

use App\Http\Middleware\CleanStrings;
use Illuminate\Support\Str;

/**
 * A text as it is saved: without the spaces around it, nor the invisible characters that come with a pasted one, such as
 * the direction marks of a contacts app. Same result as `utilities/clean-text.ts` in the app.
 *
 * Every request goes through it, in {@see CleanStrings}. Call it only for what was saved before.
 */
final class CleanText
{
    /** U+200C and U+200D write some languages and join some emojis, and the last ones make the flag of Scotland. */
    private const string INVISIBLE = '/(?![\x{200C}\x{200D}\x{E0020}-\x{E007F}])\p{Cf}/u';

    public static function clean(string $text): string
    {
        return Str::trim(preg_replace(self::INVISIBLE, '', $text) ?? $text);
    }

    public static function phone(string $phone): string
    {
        return Str::trim(preg_replace('/\p{Cf}/u', '', $phone) ?? $phone);
    }
}
