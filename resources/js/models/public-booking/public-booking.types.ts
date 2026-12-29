import type { BookingTotal } from '../../utilities/ticket-type-display';

/** What a trip accepts in one booking, all the ticket types together for the minimum and the maximum. */
export type TripTicketConstraints = {
    /** Some may have been deleted since. */
    allowed_ticket_type_ids: string[];
    min_per_booking: number;
    max_per_booking: number | null;
};

export type BookingTripOption = {
    id: string;
    scheduled_departure_at: string;
    capacity: number;
    remaining_capacity: number;
    product_id: string;
    product_name: string;
    product_description: string | null;
    product_banner_url: string | null;
    boat_type_banner_url: string | null;
    water_route_name: string | null;
    water_route_duration_minutes: number | null;
    ticket_constraints: TripTicketConstraints | null;
};

export type BookingTicketTypeOption = {
    id: string;
    title: string;
    price_cents: number | null;
    is_pay_what_you_can: boolean;
    min_per_purchase: number;
    max_per_purchase: number | null;
    depends_on_ticket_type_id: string | null;
    max_per_reference_ticket: number | null;
};

export type BookingOptionsPayload = {
    trips: BookingTripOption[];
    ticket_types: BookingTicketTypeOption[];
    booking_questions: string[];
};

export type PublicBookingStatus = 'pending' | 'confirmed' | 'expired' | 'cancelled' | 'trip_cancelled' | 'departed';

export type CreatedBookingPayload = {
    id: string;
    /** Absent from a booking kept by an older version of the page, as is the secret. */
    status?: PublicBookingStatus;
    /** Proves to the server that this device made the booking. Added by the page, which drew it. */
    guest_token?: string | null;
    /** Whether the guest has to check it: they may have changed the form after this request left. Added by the page. */
    is_to_check?: boolean;
    trip_id: string;
    total_tickets: number;
    contact_name: string;
    contact_email: string;
    /** End of the hold while the guest confirms their email address; null once confirmed. */
    confirmation_expires_at: string | null;
    /** See `toPublicBookingPreview()`. */
    summary: Record<string, unknown>;
    /** Null when it is not known, absent from a booking kept by an older version of the page. */
    total?: BookingTotal | null;
};

export type PublicBookingProductFilterOption = {
    id: string;
    name: string;
    description: string | null;
    bannerUrl: string | null;
};
