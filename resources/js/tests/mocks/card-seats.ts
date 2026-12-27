import type { ControlPanelBookingTicketRow } from '../../utilities/control-panel-manifest';
import { countTripSeats, type TripSeats } from '../../utilities/trip-seats';

/** The part of a trip card that says who holds a seat, counted like the app does. */
export function cardSeats({
    capacity = null,
    status = null,
    passengers = [],
    pending = [],
    released = [],
}: {
    capacity?: number | null;
    /** Of the departure. Null for a trip that has none. */
    status?: string | null;
    passengers?: readonly unknown[];
    pending?: ControlPanelBookingTicketRow[];
    released?: ControlPanelBookingTicketRow[];
}): { seats: TripSeats; pendingTickets: ControlPanelBookingTicketRow[]; releasedTickets: ControlPanelBookingTicketRow[] } {
    const { seats } = countTripSeats({
        capacity,
        voyage: status === null ? null : { status },
        tickets: [...pending, ...released.map((ticket) => ({ ...ticket, released_at: '2026-01-01T00:00:00Z' }))],
        // They boarded with a ticket that the card does not list.
        passengers: passengers.map((_, index) => ({ id: `p${index}`, booking_id: null })),
        nowMs: 0,
    });

    return { seats, pendingTickets: pending, releasedTickets: released };
}
