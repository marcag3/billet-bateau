<?php

namespace App\Data\PowerSync\Programs;

use App\Data\PowerSync\Casts\LooseBooleanCast;
use App\Data\PowerSync\Casts\SlugInputCast;
use App\Data\PowerSync\Casts\ThemeColorCast;
use App\Data\PowerSync\Casts\TrimmedNullableStringCast;
use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Models\Program;
use App\Support\Media\ImageUpload;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rule;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;
use Spatie\LaravelData\Support\Validation\ValidationContext;

/**
 * Validated payload of a PowerSync programs PUT that creates a row (inner {@code data} object).
 *
 * Omitted keys remain {@see Optional}: the row is created with its defaults, then takes the columns sent like a change.
 */
class ProgramPutData extends Data
{
    public function __construct(
        #[WithCast(TrimmedStringCast::class)]
        public string|Optional|null $name = new Optional,
        public string|Optional|null $description = new Optional,
        #[WithCast(ThemeColorCast::class)]
        public string|Optional|null $theme_color = new Optional,
        #[WithCast(LooseBooleanCast::class)]
        public bool|int|string|Optional|null $is_active = new Optional,
        #[WithCast(SlugInputCast::class)]
        public string|Optional|null $slug = new Optional,
        public string|Optional|null $start_date = new Optional,
        public string|Optional|null $end_date = new Optional,
        #[WithCast(TrimmedNullableStringCast::class)]
        public string|Optional|null $line_1 = new Optional,
        #[WithCast(TrimmedNullableStringCast::class)]
        public string|Optional|null $line_2 = new Optional,
        #[WithCast(TrimmedNullableStringCast::class)]
        public string|Optional|null $city = new Optional,
        #[WithCast(TrimmedNullableStringCast::class)]
        public string|Optional|null $postal_code = new Optional,
        #[WithCast(TrimmedNullableStringCast::class)]
        public string|Optional|null $country = new Optional,
        public string|Optional|null $timezone = new Optional,
        /** @var list<string>|string|Optional|null */
        public array|string|Optional|null $booking_questions = new Optional,
        #[WithCast(TrimmedNullableStringCast::class)]
        public string|Optional|null $email_signature = new Optional,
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
    public static function rules(?ValidationContext $context = null): array
    {
        return [
            'name' => ['sometimes', 'required', 'string', 'max:255'],
            'description' => ['nullable', 'string', 'max:'.Program::DESCRIPTION_MAX_LENGTH],
            'theme_color' => ['sometimes', 'required', 'string', 'regex:/^#([0-9a-fA-F]{6})$/'],
            'is_active' => ['sometimes', 'required', 'boolean'],
            'slug' => ['sometimes', 'required', 'string', 'max:255', 'regex:/[\p{L}\p{N}]/u'],
            'start_date' => ['sometimes', 'required', 'date_format:Y-m-d'],
            'end_date' => ['sometimes', 'required', 'date_format:Y-m-d'],
            'line_1' => ['nullable', 'string', 'max:255'],
            'line_2' => ['nullable', 'string', 'max:255'],
            'city' => ['nullable', 'string', 'max:120'],
            'postal_code' => ['nullable', 'string', 'max:32'],
            'country' => ['nullable', 'string', 'max:120'],
            'timezone' => ['sometimes', 'required', 'string', Rule::in(timezone_identifiers_list())],
            'booking_questions' => ['sometimes'],
            'email_signature' => ['nullable', 'string', 'max:1000'],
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
