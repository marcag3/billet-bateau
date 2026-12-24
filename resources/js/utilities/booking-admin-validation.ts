import { resolveTripDisplayStatus } from './trip-display-status';

/** Trips in scheduled (prévu) or boarding status can receive bookings. */
export function isTripSelectableForBooking(
    voyage: { status?: string | null } | null,
): boolean {
    const displayStatus = resolveTripDisplayStatus(voyage?.status);
    return displayStatus === 'scheduled' || displayStatus === 'boarding';
}

export function tripHasCapacityForBookingMove(input: {
    tripCapacity: number | null;
    activeBookedTicketCount: number;
    bookingTicketCount: number;
}): boolean {
    const capacity = input.tripCapacity;
    if (capacity == null || !Number.isFinite(Number(capacity))) {
        return true;
    }

    const maxSeats = Math.max(0, Math.floor(Number(capacity)));
    const needed = Math.max(0, input.bookingTicketCount);
    const occupied = Math.max(0, input.activeBookedTicketCount);

    return occupied + needed <= maxSeats;
}
