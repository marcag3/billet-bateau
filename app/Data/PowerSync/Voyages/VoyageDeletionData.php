<?php

namespace App\Data\PowerSync\Voyages;

use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

final class VoyageDeletionData extends Data
{
    /**
     * @param  list<string>|Optional|null  $seen_passenger_ids  The boardings on the departure when staff chose to delete
     *                                                          it. Devices that queued a deletion before the field
     *                                                          existed leave it out.
     */
    public function __construct(
        public array|Optional|null $seen_passenger_ids = new Optional,
    ) {}

    /**
     * @return array<string, list<string>>
     */
    public static function rules(): array
    {
        return [
            'seen_passenger_ids' => ['sometimes', 'nullable', 'array', 'list'],
            'seen_passenger_ids.*' => ['string', 'ulid'],
        ];
    }
}
