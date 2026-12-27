import { boardedPeople, type Boarding } from './boarded-people';
import { isBookingCancelled } from './booking-actions';
import { isSeatReleased, ticketsWithoutPassenger } from './booking-attendance';
import { bookingConfirmationState } from './booking-confirmation';
import { hasDeparted, isBeforeDeparture, isTripFinished, type Departure } from './trip-voyage';

/**
 * The seats of one trip. `shown` is for people to read, `held` decides what can still be sold: they only differ
 * after the departure, when an absent guest left an empty seat that nobody else can book.
 */
export type TripSeats = {
    /** Null when it is unknown: everyone then fits. */
    capacity: number | null;
    /** Seats taken, as every screen of the panel shows them. After the departure, only by the people on board. */
    shown: number;
    /** Seats that no new ticket can take, counted like the server does before it accepts one. */
    held: number;
    /** People on board, whatever the status of the departure. */
    aboard: number;
    /** What `shown` leaves. Null without a known capacity. */
    free: number | null;
    /**
     * The guests that the totals of the day count as booked: those still expected on a trip to leave, nobody
     * after the departure, and on a cancelled trip everyone whose booking was not cancelled with it.
     */
    awaited: number;
};

type SeatTicket = {
    id: string;
    booking_id: string | null;
    released_at?: string | null;
    booking_deleted_at?: string | null;
    booking_confirmation_expires_at?: string | null;
};

type SeatPassenger = Boarding & { booking_id: string | null };

/** The only place that says what a capacity means: whole seats, 0 for a trip that takes nobody, null when unknown. */
export function seatCapacity(capacity: unknown): number | null {
    if (capacity == null || !Number.isFinite(Number(capacity))) {
        return null;
    }
    return Math.max(0, Math.floor(Number(capacity)));
}

/** Null without a known capacity. */
export function freeSeatCount(taken: number, capacity: unknown): number | null {
    const seats = seatCapacity(capacity);
    return seats === null ? null : Math.max(0, seats - taken);
}

/**
 * @param trip.tickets Every ticket of the trip, with the dates of its booking.
 * @param trip.passengers Every boarding on a departure of the trip.
 */
export function countTripSeats<T extends SeatTicket>(trip: {
    capacity: unknown;
    voyage: Departure;
    tickets: readonly T[];
    passengers: readonly SeatPassenger[];
    nowMs: number;
}): {
    seats: TripSeats;
    /** Nobody boarded with them, and they hold a seat. */
    pendingTickets: T[];
    /** Nobody boarded with them, and staff gave their seat away. */
    releasedTickets: T[];
} {
    const { voyage, passengers, nowMs } = trip;
    const isActive = (ticket: T): boolean => !isBookingCancelled(ticket.booking_deleted_at);
    // Cancelling a trip cancels its bookings: its card still lists them.
    const isTripCancelled = isTripFinished(voyage) && !hasDeparted(voyage);

    const unboarded = ticketsWithoutPassenger(trip.tickets, passengers);
    const listed = unboarded.filter(
        (ticket) =>
            (isTripCancelled || isActive(ticket)) &&
            bookingConfirmationState(ticket.booking_confirmation_expires_at, nowMs) !== 'expired',
    );
    const pendingTickets = listed.filter((ticket) => !isSeatReleased(ticket));

    const aboard = boardedPeople(passengers).length;
    const held = aboard + pendingTickets.length;
    const shown = hasDeparted(voyage) ? aboard : held;

    const awaitedOnCancelledTrip = (): number =>
        trip.tickets.filter(isActive).length -
        unboarded.filter(isActive).length +
        pendingTickets.filter(isActive).length;

    return {
        seats: {
            capacity: seatCapacity(trip.capacity),
            shown,
            held,
            aboard,
            free: freeSeatCount(shown, trip.capacity),
            awaited: isTripCancelled ? awaitedOnCancelledTrip() : shown - aboard,
        },
        pendingTickets,
        releasedTickets: listed.filter(isSeatReleased),
    };
}

/** Whether this many new tickets still have a seat: a sale, an added ticket, a booking that is moved or restored. */
export function hasSeatsForTickets({ capacity, held }: TripSeats, count: number): boolean {
    return capacity === null || held + count <= capacity;
}

/**
 * Whether the guests with these tickets can board, all together. Before the departure, the seat of a pending
 * ticket is already counted: even on an overbooked trip, its guest boards until the boat is full of people on
 * board. A released ticket needs a seat that nobody holds. After the departure, only the people on board take one.
 */
export function hasSeatsToBoard(
    trip: { voyage: Departure; seats: TripSeats; pendingTickets: readonly { id: string }[] },
    tickets: readonly { id: string }[],
): boolean {
    const { capacity, shown, aboard } = trip.seats;
    const countedIds = new Set(isBeforeDeparture(trip.voyage) ? trip.pendingTickets.map(({ id }) => id) : []);
    const newcomers = tickets.filter(({ id }) => !countedIds.has(id)).length;

    return capacity === null || (newcomers === 0 ? aboard + tickets.length : shown + newcomers) <= capacity;
}
