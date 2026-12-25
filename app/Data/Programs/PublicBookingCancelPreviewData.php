<?php

namespace App\Data\Programs;

use Spatie\LaravelData\Data;

final class PublicBookingCancelPreviewData extends Data
{
    public function __construct(
        public string $id,
        public string $program_name,
        /** Null when guests cannot open the page of the program. */
        public ?string $program_slug,
        public string $contact_name,
        public string $departure_at,
        public string $timezone,
        public string $ticket_summary,
        public ?string $product_name,
        public ?string $product_description,
        public ?string $product_banner_url,
        public ?string $boat_type_banner_url,
        /** Of the program, null when staff gave none. */
        public ?string $address,
        public ?string $map_url,
        public bool $attendance_confirmed,
    ) {}
}
