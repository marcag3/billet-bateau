<?php

namespace App\Rules;

use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * Ten digits, or eight with the « + » of a country code. Same rule as `isCallablePhone` in `zod-fields.ts`.
 *
 * Only for a guest who books online: a device may still hold a shorter number in its queued writes.
 */
final class CallablePhoneNumber implements ValidationRule
{
    /**
     * A pasted number may hold a no-break space, hence the `u`. With it, `\d` takes the digits of every script.
     * The invisible U+FEFF is a space for JavaScript only. The forms drop it, but a device may still hold one in its
     * queued writes.
     */
    public const string CHARACTERS = '/^[+0-9\s\x{FEFF}().-]+$/u';

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        $phone = is_string($value) ? $value : '';
        $digitCount = strlen((string) preg_replace('/\D/', '', $phone));

        if (preg_match(self::CHARACTERS, $phone) !== 1 || $digitCount < (str_contains($phone, '+') ? 8 : 10)) {
            $fail(__('Enter 10 digits, or + and the country code.'));
        }
    }
}
