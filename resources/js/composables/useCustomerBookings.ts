import { ref } from 'vue';
import {
    cancel as cancelRoute,
    changeTrip as changeTripRoute,
    index,
    reduce as reduceRoute,
    trips as tripsRoute,
} from '../actions/App/Http/Controllers/Api/CustomerBookingController';
import type { BookingTicketTypeOption, BookingTripOption } from '../models/public-booking/public-booking.types';
import { fetchPublicJson, sendPublicJson } from '../services/publicApi';
import type { BookingTotal } from '../utilities/ticket-type-display';
import { toPublicBookingPreview, type PublicBookingPreview } from './usePublicBookingPreview';

export type CustomerBooking = {
    status: 'upcoming' | 'past' | 'cancelled';
    /** Why the customer can no longer change it, null while they can. */
    blockReason: string | null;
    summary: PublicBookingPreview;
    /** Types this booking has tickets of. */
    ticketTypes: BookingTicketTypeOption[];
    ticketQuantities: Record<string, number>;
    /** What one ticket of each type cost when it was booked, for the types where it is known. */
    ticketPrices: Record<string, BookingTotal>;
    /** Null when it is not known, or not to be paid. */
    total: BookingTotal | null;
    /** The fewest tickets the customer can keep without cancelling. */
    minTickets: number;
};

type CustomerBookingPayload = {
    status: CustomerBooking['status'];
    block_reason: string | null;
    summary: Record<string, unknown>;
    ticket_types: BookingTicketTypeOption[];
    ticket_quantities: Record<string, number>;
    ticket_prices: Record<string, BookingTotal>;
    total: BookingTotal | null;
    min_tickets: number;
};

/** Bookings of the signed-in customer. Requests throw: see `publicApiErrorStatus()`. */
export function useCustomerBookings() {
    const bookings = ref<CustomerBooking[]>([]);

    async function load(): Promise<void> {
        const { data } = (await fetchPublicJson(index.url())) as { data: CustomerBookingPayload[] };
        bookings.value = data.map((booking) => ({
            status: booking.status,
            blockReason: booking.block_reason,
            summary: toPublicBookingPreview(booking.summary),
            ticketTypes: booking.ticket_types,
            ticketQuantities: booking.ticket_quantities,
            ticketPrices: booking.ticket_prices,
            total: booking.total,
            minTickets: booking.min_tickets,
        }));
    }

    async function loadTrips(bookingId: string): Promise<BookingTripOption[]> {
        return ((await fetchPublicJson(tripsRoute.url(bookingId))) as { data: BookingTripOption[] }).data;
    }

    async function changeTrip(bookingId: string, tripId: string): Promise<void> {
        await sendPublicJson('PATCH', changeTripRoute.url(bookingId), { trip_id: tripId });
    }

    async function reduce(bookingId: string, quantitiesToKeep: Record<string, number>): Promise<void> {
        await sendPublicJson('PATCH', reduceRoute.url(bookingId), { ticket_quantities: quantitiesToKeep });
    }

    async function cancel(bookingId: string): Promise<void> {
        await sendPublicJson('DELETE', cancelRoute.url(bookingId));
    }

    return { bookings, load, loadTrips, changeTrip, reduce, cancel };
}
