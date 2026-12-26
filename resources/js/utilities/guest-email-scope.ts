import { isBookingCancelled } from './booking-actions';
import { bookingConfirmationState } from './booking-confirmation';
import { hasDeparted } from './trip-voyage';

type EmailBooking = {
    id: string;
    trip_id: string | null;
    contact_email: string | null;
    deleted_at: string | null;
    confirmation_expires_at?: string | null;
};

/** What the device knows. */
export type GuestEmailRows = {
    bookings: readonly EmailBooking[];
    voyages: readonly { trip_id: string | null; status: string | null }[];
    checkIns: readonly { booking_id: string | null }[];
    passengers: readonly { booking_id: string | null }[];
};

export type RescheduleScope = {
    /** Confirmed bookings whose guest has to know. */
    bookings: number;
    /** Those with an address, who get an email. */
    emails: number;
};

/** `guestToTell`: no email can leave, so staff tell the guest. `nothingToTell`: the guest left or boarded. */
export type CancellationEmail = 'sent' | 'guestToTell' | 'nothingToTell';

function hasAddress(booking: EmailBooking): boolean {
    return String(booking.contact_email ?? '').trim() !== '';
}

/** Same rule as `Booking::isAwaitingDeparture()` on the server. */
function isAwaitingDeparture(
    booking: EmailBooking,
    departureAt: Date | string | null,
    { voyages, checkIns, passengers }: GuestEmailRows,
    nowMs: number,
): boolean {
    return (
        new Date(departureAt ?? '').getTime() > nowMs &&
        !voyages.some((voyage) => voyage.trip_id === booking.trip_id && hasDeparted(voyage)) &&
        ![...checkIns, ...passengers].some(({ booking_id }) => booking_id === booking.id)
    );
}

/** Who the server tells when a trip changes time: `departureAt` is the new one. */
export function tripRescheduleScope(
    { tripId, departureAt, nowMs }: { tripId: string; departureAt: string; nowMs: number },
    rows: GuestEmailRows,
): RescheduleScope {
    const toTell = rows.bookings.filter(
        (booking) =>
            booking.trip_id === tripId &&
            !isBookingCancelled(booking.deleted_at) &&
            bookingConfirmationState(booking.confirmation_expires_at, nowMs) === 'confirmed' &&
            isAwaitingDeparture(booking, departureAt, rows, nowMs),
    );

    return { bookings: toTell.length, emails: toTell.filter(hasAddress).length };
}

/** Whether the server tells the guest when staff cancel a booking alone. */
export function bookingCancellationEmail(
    {
        bookingId,
        ticketCount,
        trips,
        nowMs,
    }: {
        bookingId: string;
        ticketCount: number;
        trips: readonly { id: string; scheduled_departure_at: Date | string | null }[];
        nowMs: number;
    },
    rows: GuestEmailRows,
): CancellationEmail {
    const booking = rows.bookings.find(({ id }) => id === bookingId);
    const trip = trips.find(({ id }) => id === booking?.trip_id);
    if (booking === undefined || trip === undefined) {
        return 'guestToTell';
    }
    if (!isAwaitingDeparture(booking, trip.scheduled_departure_at, rows, nowMs)) {
        return 'nothingToTell';
    }

    return ticketCount > 0 &&
        hasAddress(booking) &&
        bookingConfirmationState(booking.confirmation_expires_at, nowMs) === 'confirmed'
        ? 'sent'
        : 'guestToTell';
}
