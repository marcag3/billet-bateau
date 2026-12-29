<?php

namespace App\Rules;

use App\Data\PowerSync\Values\GeoJsonLineStringParser;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;
use InvalidArgumentException;

/**
 * Validates that the value is a GeoJSON string that parses to a line of two points or more. Staff read the refusal.
 */
final class GeoJsonLineStringRule implements ValidationRule
{
    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        try {
            GeoJsonLineStringParser::parse(is_string($value) ? $value : '');
        } catch (InvalidArgumentException) {
            $fail(__('The trace of the route cannot be read. Draw it again on the map.'));
        }
    }
}
