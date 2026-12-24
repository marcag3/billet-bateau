type AttendanceTicket = { id: string; booking_id: string | null; released_at?: string | null };

type AttendancePassenger = {
    booking_id: string | null;
    booking_ticket_id?: string | null;
};

function normalizeId(raw: unknown): string {
    return String(raw ?? '').trim();
}

/** Staff gave this ticket's seat away. Whoever boards with it anyway still takes a seat. */
export function isSeatReleased(ticket: { released_at?: string | null }): boolean {
    return normalizeId(ticket.released_at).length > 0;
}

/**
 * Tickets nobody has boarded with. Before departure they are pending; after departure, absent.
 *
 * Passengers recorded before per-ticket check-in have no `booking_ticket_id`: each one
 * accounts for one of the remaining tickets of its booking, released ones first.
 */
export function ticketsWithoutPassenger<T extends AttendanceTicket>(
    tickets: readonly T[],
    passengers: readonly AttendancePassenger[],
): T[] {
    const boardedTicketIds = new Set<string>();
    const unlinkedCountByBookingId = new Map<string, number>();

    for (const passenger of passengers) {
        const ticketId = normalizeId(passenger.booking_ticket_id);
        if (ticketId.length > 0) {
            boardedTicketIds.add(ticketId);
            continue;
        }
        const bookingId = normalizeId(passenger.booking_id);
        if (bookingId.length > 0) {
            unlinkedCountByBookingId.set(
                bookingId,
                (unlinkedCountByBookingId.get(bookingId) ?? 0) + 1,
            );
        }
    }

    const releasedFirst = [
        ...tickets.filter(isSeatReleased),
        ...tickets.filter((ticket) => !isSeatReleased(ticket)),
    ];
    for (const ticket of releasedFirst) {
        const ticketId = normalizeId(ticket.id);
        const bookingId = normalizeId(ticket.booking_id);
        const unlinked = unlinkedCountByBookingId.get(bookingId) ?? 0;
        if (unlinked > 0 && !boardedTicketIds.has(ticketId)) {
            unlinkedCountByBookingId.set(bookingId, unlinked - 1);
            boardedTicketIds.add(ticketId);
        }
    }

    return tickets.filter((ticket) => !boardedTicketIds.has(normalizeId(ticket.id)));
}

export const LATE_CANCELLATION_HOURS = 24;

export type AttendanceCounts = {
    present: number;
    absent: number;
    cancelledByCustomer: number;
    /** Subset of `cancelledByCustomer`, less than 24 hours before departure. */
    cancelledLate: number;
    cancelledByUs: number;
    /** Cancelled before the app recorded who cancelled. */
    cancelledUnknown: number;
};

export type AttendanceBooking = {
    id: string;
    deleted_at: string | null;
    cancelled_by: string | null;
    cancelled_by_voyage_id: string | null;
    confirmation_expires_at?: string | null;
};

export function emptyAttendanceCounts(): AttendanceCounts {
    return {
        present: 0,
        absent: 0,
        cancelledByCustomer: 0,
        cancelledLate: 0,
        cancelledByUs: 0,
        cancelledUnknown: 0,
    };
}

function isLateCancellation(deletedAt: string, departureAt: string | null): boolean {
    if (departureAt == null) {
        return false;
    }
    const noticeMs = new Date(departureAt).getTime() - new Date(deletedAt).getTime();
    return noticeMs < LATE_CANCELLATION_HOURS * 60 * 60 * 1000;
}

/**
 * Counts are in tickets (seats), not bookings. Nobody expected a booking that was never confirmed:
 * whoever boarded with it is present, and the rest counts neither as absent nor as cancelled.
 */
export function computeTripAttendance(input: {
    departureAt: string | null;
    hasDeparted: boolean;
    bookings: readonly AttendanceBooking[];
    tickets: readonly AttendanceTicket[];
    passengers: readonly AttendancePassenger[];
}): AttendanceCounts {
    const counts = emptyAttendanceCounts();
    const bookingsById = new Map(input.bookings.map((booking) => [booking.id, booking]));
    const activeTickets: AttendanceTicket[] = [];
    const unconfirmedTickets: AttendanceTicket[] = [];

    for (const ticket of input.tickets) {
        const booking = bookingsById.get(normalizeId(ticket.booking_id));
        if (booking == null) {
            continue;
        }
        const deletedAt = normalizeId(booking.deleted_at);
        if (normalizeId(booking.confirmation_expires_at).length > 0) {
            if (deletedAt.length === 0) {
                unconfirmedTickets.push(ticket);
            }
        } else if (deletedAt.length === 0) {
            activeTickets.push(ticket);
        } else if (booking.cancelled_by === 'customer') {
            counts.cancelledByCustomer += 1;
            if (isLateCancellation(deletedAt, input.departureAt)) {
                counts.cancelledLate += 1;
            }
        } else if (
            booking.cancelled_by === 'staff' ||
            normalizeId(booking.cancelled_by_voyage_id).length > 0
        ) {
            counts.cancelledByUs += 1;
        } else {
            counts.cancelledUnknown += 1;
        }
    }

    if (input.hasDeparted) {
        counts.absent = ticketsWithoutPassenger(activeTickets, input.passengers).length;
        counts.present =
            activeTickets.length -
            counts.absent +
            unconfirmedTickets.length -
            ticketsWithoutPassenger(unconfirmedTickets, input.passengers).length;
    }

    return counts;
}

export function sumAttendanceCounts(rows: readonly AttendanceCounts[]): AttendanceCounts {
    const total = emptyAttendanceCounts();
    for (const row of rows) {
        for (const key of Object.keys(total) as (keyof AttendanceCounts)[]) {
            total[key] += row[key];
        }
    }
    return total;
}

/** Share of expected guests who did not show up, or null when nobody was expected. */
export function absenceRate(counts: AttendanceCounts): number | null {
    const expected = counts.present + counts.absent;
    return expected === 0 ? null : counts.absent / expected;
}
