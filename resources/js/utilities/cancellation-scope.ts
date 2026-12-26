import { isBookingCancelled } from './booking-actions';
import { bookingConfirmationState } from './booking-confirmation';

type ScopeBooking = {
    id: string;
    trip_id: string | null;
    contact_email: string | null;
    deleted_at: string | null;
    cancelled_by_voyage_id?: string | null;
    confirmation_expires_at?: string | null;
};

export type CancellationScope = {
    bookings: number;
    /** Every ticket of these bookings, those whose seat was given away too. */
    tickets: number;
    /** Bookings whose guest gets an email. The others have no email address. */
    emails: number;
};

type ScopeInput = {
    tripId: string;
    bookings: readonly ScopeBooking[];
    tickets: readonly { booking_id: string | null }[];
    nowMs: number;
};

function isFilled(value: unknown): boolean {
    return String(value ?? '').trim().length > 0;
}

/** A booking that was not confirmed in time is left out: nobody expects its guest, who gets no email. */
function scopeOf(
    { bookings, tickets, nowMs }: ScopeInput,
    isAffected: (booking: ScopeBooking) => boolean,
): CancellationScope {
    const affected = bookings.filter(
        (booking) =>
            isAffected(booking) &&
            bookingConfirmationState(booking.confirmation_expires_at, nowMs) !== 'expired',
    );
    const ids = new Set(affected.map((booking) => booking.id));

    return {
        bookings: affected.length,
        tickets: tickets.filter((ticket) => ids.has(String(ticket.booking_id))).length,
        emails: affected.filter((booking) => isFilled(booking.contact_email)).length,
    };
}

/** What `VoyageLifecycle::cancelTrip()` cancels on the server. */
export function tripCancellationScope(input: ScopeInput): CancellationScope {
    return scopeOf(
        input,
        (booking) => booking.trip_id === input.tripId && !isBookingCancelled(booking.deleted_at),
    );
}

/**
 * What `VoyageLifecycle::restoreTrip()` restores on the server. The server cancels the bookings of a cancelled trip:
 * those still active here are cancelled, then restored, once the device syncs.
 */
export function tripRestorationScope(input: ScopeInput & { voyageId: string }): CancellationScope {
    return scopeOf(
        input,
        (booking) =>
            booking.cancelled_by_voyage_id === input.voyageId ||
            (booking.trip_id === input.tripId && !isBookingCancelled(booking.deleted_at)),
    );
}
