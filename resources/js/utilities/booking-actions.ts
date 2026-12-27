import { boardedPeople, type Boarding } from './boarded-people';
import { bookingConfirmationState } from './booking-confirmation';
import { findTripVoyage, voyageActionBlock, type Departure } from './trip-voyage';

/** @param deletedAt `deleted_at` of the booking: a cancelled booking keeps its row. */
export function isBookingCancelled(deletedAt: string | null | undefined): boolean {
    return String(deletedAt ?? '').trim() !== '';
}

type BookingRow = {
    deleted_at: string | null;
    cancelled_by_voyage_id?: string | null;
    confirmation_expires_at?: string | null;
};

/** Everything that decides what staff can do with a booking. */
export type BookingSituation = {
    booking: BookingRow;
    /** Null for a trip without a departure yet, or that was deleted. */
    voyage: Departure;
    ticketCount: number;
    /**
     * Who is on a manifest with this booking. A check-in without a passenger does not count: old removals left
     * some behind, and staff have nobody to take off.
     */
    passengerCount: number;
};

/** The situation of a booking among the rows of the device, or null when the booking is gone. */
export function bookingSituation(
    bookingId: string,
    rows: {
        bookings: readonly (BookingRow & { id: string; trip_id: string | null })[];
        tickets: readonly { booking_id: string | null }[];
        passengers: readonly (Boarding & { booking_id: string | null })[];
        voyages: readonly { id: string; trip_id: string | null; status?: string | null }[];
    },
): BookingSituation | null {
    const booking = rows.bookings.find(({ id }) => id === bookingId);
    if (booking === undefined) {
        return null;
    }
    const isOfBooking = (row: { booking_id: string | null }): boolean => row.booking_id === bookingId;

    return {
        booking,
        // Departures whose trip was deleted have no trip either.
        voyage: booking.trip_id === null ? null : findTripVoyage(rows.voyages, booking.trip_id),
        ticketCount: rows.tickets.filter(isOfBooking).length,
        passengerCount: boardedPeople(rows.passengers.filter(isOfBooking)).length,
    };
}

/** Cancelled because its trip was: it comes back with the trip, and the server refuses to change it until then. */
export function isCancelledWithTrip(booking: BookingRow): boolean {
    return isBookingCancelled(booking.deleted_at) && String(booking.cancelled_by_voyage_id ?? '').trim() !== '';
}

/** What an action depends on, besides the situation of the booking. */
type ActionContext = {
    cancel: [];
    /** Cancel a booking that has no ticket. */
    delete: [];
    /** `hasSeats`: enough seats are left on the trip for the whole booking. */
    restore: [seats: { hasSeats: boolean }];
    /** Vouch for a guest who has not confirmed their email address. */
    confirm: [seats: { hasSeats: boolean; nowMs: number }];
    changeTrip: [];
    /** Save the form. On another trip, a cancelled booking is booked again. */
    save: [form: { changesTrip: boolean }];
    addTicket: [seats: { isTripFull: boolean; nowMs: number }];
    editTicket: [];
    /** The last ticket cancels the booking. */
    removeTicket: [];
};

export type BookingAction = keyof ActionContext;

const CHECK_IN_BLOCKS = {
    cancel: 'programsControlAdmin.cancelLockedByCheckIn',
    changeTrip: 'programsControlAdmin.tripLockedByCheckIn',
    tickets: 'programsControlAdmin.ticketsLockedByCheckIn',
};

function cancelBlock({ booking, voyage, ticketCount, passengerCount }: BookingSituation): string | null {
    if (isBookingCancelled(booking.deleted_at)) {
        return 'programsControlAdmin.bookingAlreadyCancelled';
    }
    // After the departure, a guest who did not board stays absent. Without a ticket, nobody is.
    const departureBlock = ticketCount > 0 ? voyageActionBlock(voyage, 'removeBooking') : null;
    return departureBlock ?? (passengerCount > 0 ? CHECK_IN_BLOCKS.cancel : null);
}

/** The server refuses any change to the tickets of a cancelled booking. */
function editTicketBlock({ booking }: BookingSituation): string | null {
    if (isCancelledWithTrip(booking)) {
        return 'programsControlAdmin.lockedByTripCancellation';
    }
    return isBookingCancelled(booking.deleted_at) ? 'programsControlAdmin.ticketsLockedByCancellation' : null;
}

function ticketCountBlock(situation: BookingSituation): string | null {
    return editTicketBlock(situation) ?? (situation.passengerCount > 0 ? CHECK_IN_BLOCKS.tickets : null);
}

const ACTION_BLOCKS: {
    [Action in BookingAction]: (situation: BookingSituation, ...context: ActionContext[Action]) => string | null;
} = {
    cancel: cancelBlock,
    delete: (situation) =>
        situation.ticketCount > 0 ? 'programsControlAdmin.deleteLockedByTickets' : cancelBlock(situation),
    restore: ({ booking }, { hasSeats }) => {
        if (!isBookingCancelled(booking.deleted_at)) {
            return 'programsControlAdmin.bookingNotCancelled';
        }
        if (isCancelledWithTrip(booking)) {
            return 'programsControlAdmin.lockedByTripCancellation';
        }
        return hasSeats ? null : 'programsControl.capacityFull';
    },
    confirm: ({ booking }, { hasSeats, nowMs }) => {
        if (isBookingCancelled(booking.deleted_at)) {
            return 'programsControlAdmin.bookingAlreadyCancelled';
        }
        // A booking on hold still has its seats; an expired one needs seats that are still free.
        const isExpired = bookingConfirmationState(booking.confirmation_expires_at, nowMs) === 'expired';
        return isExpired && !hasSeats ? 'programsControl.capacityFull' : null;
    },
    // A guest on board stays on the manifest of their trip, so the booking cannot leave it.
    changeTrip: ({ booking, passengerCount }) => {
        if (isCancelledWithTrip(booking)) {
            return 'programsControlAdmin.lockedByTripCancellation';
        }
        return passengerCount > 0 ? CHECK_IN_BLOCKS.changeTrip : null;
    },
    save: ({ booking }, { changesTrip }) => {
        if (isCancelledWithTrip(booking)) {
            return 'programsControlAdmin.lockedByTripCancellation';
        }
        return isBookingCancelled(booking.deleted_at) && !changesTrip
            ? 'programsControlAdmin.saveLockedByCancellation'
            : null;
    },
    addTicket: (situation, { isTripFull, nowMs }) => {
        const block = ticketCountBlock(situation);
        if (block !== null) {
            return block;
        }
        // A booking that was not confirmed in time holds no seat, so its new ticket takes none.
        const takesSeat = bookingConfirmationState(situation.booking.confirmation_expires_at, nowMs) !== 'expired';
        return takesSeat && isTripFull ? 'programsControl.capacityFull' : null;
    },
    editTicket: editTicketBlock,
    removeTicket: (situation) =>
        ticketCountBlock(situation) ?? (situation.ticketCount === 1 ? cancelBlock(situation) : null),
};

/**
 * Why staff cannot do this now with a booking: the key of the text that tells them. Null when they can. The
 * bookings page, the sheet of the booking and the trip card ask here, and so does the cancellation when it writes.
 *
 * The server accepts more: a device may have cancelled offline before it learnt that the trip had left.
 */
export function bookingActionBlock<Action extends BookingAction>(
    situation: BookingSituation,
    action: Action,
    ...context: ActionContext[Action]
): string | null {
    return ACTION_BLOCKS[action](situation, ...context);
}

/** The same as keys of sentences to show: when the check-in is to be undone first, also why it cannot be. */
export function bookingActionReasons<Action extends BookingAction>(
    situation: BookingSituation,
    action: Action,
    ...context: ActionContext[Action]
): string[] {
    const block = bookingActionBlock(situation, action, ...context);
    if (block === null) {
        return [];
    }
    const undoBlock = Object.values(CHECK_IN_BLOCKS).includes(block)
        ? voyageActionBlock(situation.voyage, 'undoCheckIn')
        : null;

    return undoBlock === null ? [block] : [block, undoBlock];
}
