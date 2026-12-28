<?php

namespace App\Data\PowerSync\Programs;

use App\Data\PowerSync\Support\ColumnRules;
use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Support\Validation\ValidationContext;

/**
 * Validated payload for PowerSync programs PATCH (inner {@code data} object).
 */
final class ProgramPatchData extends ProgramPutData
{
    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(?ValidationContext $context = null): array
    {
        return ColumnRules::forChange(parent::rules($context));
    }
}
