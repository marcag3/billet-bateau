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

    /**
     * A phone number as it is saved: also with an ordinary character for each one that looks like it, such as the dash
     * or the dot of a web page, or the full-width digits of a Japanese keyboard.
     */
    public static function phone(string $phone): string
    {
        $visible = preg_replace(['/\p{Cf}/u', '/[\p{Pd}\x{2212}]/u', '/[\x{00B7}\x{2022}]/u'], ['', '-', '.'], $phone);

        return Str::trim($visible === null ? $phone : mb_convert_kana($visible, 'a'));
    }
}
