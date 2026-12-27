<?php

namespace App\Data\PowerSync\Products;

use App\Data\PowerSync\Casts\TrimmedNullableStringCast;
use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Support\Media\ImageUpload;
use App\Support\NumberLimits;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rule;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;

/**
 * Validated payload of a PowerSync products PUT that creates a row (inner {@code data} object).
 */
final class ProductPutData extends Data
{
    public function __construct(
        public int $capacity,
        public ?string $program_id = null,
        #[WithCast(TrimmedStringCast::class)]
        public ?string $name = null,
        public ?string $description = null,
        public ?string $boat_type_id = null,
        public ?string $water_route_id = null,
        #[WithCast(TrimmedNullableStringCast::class)]
        public ?string $banner_object_key = null,
        public ?string $banner_mime_type = null,
        public ?int $banner_size_bytes = null,
        public ?string $banner_etag = null,
        public ?string $banner_uploaded_at = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['nullable', 'ulid', 'exists:programs,id'],
            'name' => ['nullable', 'string', 'max:255'],
            'description' => ['nullable', 'string', 'max:65535'],
            'capacity' => ['required', 'integer', 'min:1', 'max:'.NumberLimits::WHOLE_NUMBER],
            'boat_type_id' => ['nullable', 'ulid', 'exists:boat_types,id'],
            'water_route_id' => ['nullable', 'ulid', 'exists:water_routes,id'],
            'banner_object_key' => [
                'nullable',
                'string',
                'max:1024',
                ImageUpload::objectKeyValidationRule(),
            ],
            'banner_mime_type' => [
                'nullable',
                'string',
                Rule::in(ImageUpload::ALLOWED_MIME_TYPES),
                'required_with:banner_object_key',
            ],
            'banner_size_bytes' => ['nullable', 'integer', 'min:1', 'max:'.ImageUpload::MAX_SIZE_BYTES, 'required_with:banner_object_key'],
            'banner_etag' => ['nullable', 'string', 'max:128'],
            'banner_uploaded_at' => ['nullable', 'string', 'max:64', 'required_with:banner_object_key'],
        ];
    }
}
