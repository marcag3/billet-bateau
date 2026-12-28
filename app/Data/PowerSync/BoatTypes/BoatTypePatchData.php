<?php

namespace App\Data\PowerSync\BoatTypes;

use App\Data\PowerSync\Casts\TrimmedNullableStringCast;
use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Data\PowerSync\Support\ColumnRules;
use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Validated payload for PowerSync boat_types PATCH (inner {@code data} object).
 */
final class BoatTypePatchData extends Data
{
    public function __construct(
        public string|Optional|null $program_id = new Optional,
        #[WithCast(TrimmedStringCast::class)]
        public string|Optional|null $name = new Optional,
        #[WithCast(TrimmedNullableStringCast::class)]
        public string|Optional|null $banner_object_key = new Optional,
        public string|Optional|null $banner_mime_type = new Optional,
        public int|Optional|null $banner_size_bytes = new Optional,
        public string|Optional|null $banner_etag = new Optional,
        public string|Optional|null $banner_uploaded_at = new Optional,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(): array
    {
        return ColumnRules::forChange(BoatTypePutData::rules());
    }
}
