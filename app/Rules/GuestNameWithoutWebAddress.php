<?php

namespace App\Rules;

use App\Support\GuestName;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * Only for a guest who books online: a device may still hold any name in its queued writes.
 */
final class GuestNameWithoutWebAddress implements ValidationRule
{
    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (is_string($value) && GuestName::hasWebAddress($value)) {
            $fail(__('Enter a name without a web or email address.'));
        }
    }
}
