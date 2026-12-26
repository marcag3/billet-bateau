<?php

namespace App\Support;

/**
 * The name of a guest. The public form checks it; emails and calendar files show it with {@see self::forDisplay()},
 * whoever typed it and whenever.
 */
final class GuestName
{
    /** Same limit as `GUEST_NAME_MAX_LENGTH` in `zod-fields.ts`. */
    public const int MAX_LENGTH = 80;

    /** Mail clients also read the full stops of other scripts as the dot of a web address. */
    private const string DOT = '[.\x{3002}\x{FF0E}\x{FF61}]';

    /**
     * Common endings only: « St.Pierre » and « Dr.Roy » are names. Same rule as `WEB_ADDRESS_PATTERN` in `zod-fields.ts`.
     */
    private const string WEB_ADDRESS = '~//|\\\\|@|www'.self::DOT.'|'.self::DOT.'[\p{L}\p{N}-]+/|'.self::DOT
        .'(?:com|net|org|info|biz|edu|gov|app|dev|shop|store|site|online|website|web|page|link|click|live|top|xyz|club|tech|cloud|space|icu|xn--[a-z0-9-]+|ca|fr|uk|us|eu|de|ru|cn|io|co|me|ly|gl|gd|cc|tv|be|ch|quebec)'
        .'(?![\p{L}\p{N}])~iu';

    public static function hasWebAddress(string $name): bool
    {
        return preg_match(self::WEB_ADDRESS, $name) === 1;
    }

    /**
     * On one line, with a space where a mail client would see a web address: « St.Pierre » reads « St. Pierre »,
     * and initials stay together. Null without a name, or when an email address stands for it.
     */
    public static function forDisplay(?string $name): ?string
    {
        $name = trim((string) preg_replace('/[\s\p{Cc}]+/u', ' ', (string) $name));

        if ($name === '' || filter_var($name, FILTER_VALIDATE_EMAIL) !== false) {
            return null;
        }

        return trim((string) preg_replace(
            ['~\s*[/\\\\]+\s*~u', '/:(?=\S)/u', '/'.self::DOT.'\K(?=\p{Cf}*[\p{L}\p{M}\p{N}]\p{Cf}*[\p{L}\p{M}\p{N}])/u'],
            [' / ', ': ', ' '],
            $name,
        ));
    }
}
