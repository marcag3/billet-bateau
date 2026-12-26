<?php

namespace App\Data\PowerSync\Voyages;

use App\Models\Voyage;
use Carbon\CarbonImmutable;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

final class VoyagePatchData extends Data
{
    public function __construct(
        public string|Optional|null $program_id = new Optional,
        public string|Optional|null $trip_id = new Optional,
        public string|Optional|null $water_route_id = new Optional,
        public CarbonImmutable|Optional|null $scheduled_departure_at = new Optional,
        public CarbonImmutable|Optional|null $started_at = new Optional,
        public CarbonImmutable|Optional|null $arrived_at = new Optional,
        public string|Optional|null $status = new Optional,
        public string|Optional|null $cancellation_reason = new Optional,
        /** The time of the departure that an undo is about. Devices that queued theirs before this field leave it out. */
        public CarbonImmutable|Optional|null $undone_started_at = new Optional,
        /** The same for an arrival. */
        public CarbonImmutable|Optional|null $undone_arrived_at = new Optional,
        /** The time that a correction replaces, null when the device had none. Older devices leave it out. */
        public CarbonImmutable|Optional|null $replaced_started_at = new Optional,
        /** The same for an arrival. */
        public CarbonImmutable|Optional|null $replaced_arrived_at = new Optional,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['sometimes', 'nullable', 'ulid', 'exists:programs,id'],
            'trip_id' => ['sometimes', 'nullable', 'ulid', 'exists:trips,id'],
            'water_route_id' => ['sometimes', 'nullable', 'ulid', 'exists:water_routes,id'],
            'scheduled_departure_at' => ['sometimes', 'nullable', 'date'],
            'started_at' => ['sometimes', 'nullable', 'date'],
            'arrived_at' => ['sometimes', 'nullable', 'date'],
            'status' => ['sometimes', 'nullable', 'string', Rule::in(['draft', 'ready', 'underway', 'completed', 'cancelled'])],
            'cancellation_reason' => ['sometimes', 'nullable', 'string', 'max:'.Voyage::CANCELLATION_REASON_MAX_LENGTH],
            'undone_started_at' => ['sometimes', 'nullable', 'date'],
            'undone_arrived_at' => ['sometimes', 'nullable', 'date'],
            'replaced_started_at' => ['sometimes', 'nullable', 'date'],
            'replaced_arrived_at' => ['sometimes', 'nullable', 'date'],
        ];
    }
}
