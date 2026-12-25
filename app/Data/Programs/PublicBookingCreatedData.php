<?php

namespace App\Data\Programs;

use Spatie\LaravelData\Data;

final class PublicBookingCreatedData extends Data
{
    /**
     * @param  list<PublicBookingTicketTypeOptionData>  $ticket_types  Types this booking has tickets of, at their price when it was made.
     * @param  array<string, int>  $ticket_quantities  By ticket type id.
     */
    public function __construct(
        public string $id,
        public string $trip_id,
        public int $total_tickets,
        public string $contact_name,
        public string $contact_email,
        /** End of the hold while the guest confirms their email address; null once confirmed. */
        public ?string $confirmation_expires_at,
        public PublicBookingCancelPreviewData $summary,
        public array $ticket_types,
        public array $ticket_quantities,
    ) {}
}
