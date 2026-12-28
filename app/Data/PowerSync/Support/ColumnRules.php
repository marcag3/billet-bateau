<?php

namespace App\Data\PowerSync\Support;

use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;

/**
 * The rule of a column is written once, in the `rules()` of the PUT that creates the row.
 */
final class ColumnRules
{
    /**
     * A change may leave any column out, and follows the rule of the creation for those it holds.
     *
     * @param  array<string, list<string|ValidationRule|Enum>>  $creationRules
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function forChange(array $creationRules): array
    {
        return array_map(static fn (array $rules): array => ['sometimes', ...$rules], $creationRules);
    }
}
