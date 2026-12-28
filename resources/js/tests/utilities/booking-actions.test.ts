import { describe, expect, it } from 'vitest';
import {
    bookingActionBlock,
    bookingActionReasons,
    bookingSituation,
    isBookingCancelled,
    type BookingSituation,
} from '../../utilities/booking-actions';

const NOW = Date.parse('2026-06-15T15:00:00Z');
const HELD = '2026-06-15T15:10:00Z';
const EXPIRED = '2026-06-15T14:50:00Z';
const CANCELLED = { deleted_at: '2026-06-15T12:00:00Z' };
const CANCELLED_WITH_TRIP = { ...CANCELLED, cancelled_by_voyage_id: 'voyage-1' };

/** A confirmed booking of two tickets, whose guests are not here yet. */
function situation(
    overrides: Partial<Omit<BookingSituation, 'booking' | 'voyage'>> & {
        booking?: Partial<BookingSituation['booking']>;
        status?: string | null;
    } = {},
): BookingSituation {
    const { booking, status = null, ...counts } = overrides;
    return {
        booking: { deleted_at: null, ...booking },
        voyage: status === null ? null : { status, trip_id: 'trip-1' },
        ticketCount: 2,
        passengerCount: 0,
        ...counts,
    };
}

const LEFT = 'programsControl.cancelBookingAfterDeparture';
const TRIP_CANCELLED = 'programsControl.cancelBookingTripCancelled';
const ALREADY_CANCELLED = 'programsControlAdmin.bookingAlreadyCancelled';
const CANCEL_ON_BOARD = 'programsControlAdmin.cancelLockedByCheckIn';
const RESTORE_TRIP = 'programsControlAdmin.lockedByTripCancellation';
const RESTORE_BOOKING = 'programsControlAdmin.ticketsLockedByCancellation';
const TICKETS_ON_BOARD = 'programsControlAdmin.ticketsLockedByCheckIn';
const FULL = 'programsControl.capacityFull';

describe('cancelling a booking', () => {
    it.each<[string, Parameters<typeof situation>[0], string | null]>([
        ['without a departure yet, or whose trip was deleted', {}, null],
        ['still expected', { status: 'ready' }, null],
        ['on hold', { status: 'ready', booking: { confirmation_expires_at: HELD } }, null],
        ['not confirmed in time', { status: 'ready', booking: { confirmation_expires_at: EXPIRED } }, null],
        ['absent, on the water', { status: 'underway' }, LEFT],
        ['absent, back', { status: 'completed' }, LEFT],
        ['not confirmed in time, on the water', { status: 'underway', booking: { confirmation_expires_at: EXPIRED } }, LEFT],
        ['of a cancelled trip, not cancelled with it yet', { status: 'cancelled' }, TRIP_CANCELLED],
        ['on board', { status: 'ready', passengerCount: 2 }, CANCEL_ON_BOARD],
        ['partly on board', { status: 'ready', passengerCount: 1 }, CANCEL_ON_BOARD],
        // Undoing the check-in would not help: the guest would then be absent.
        ['on board, on the water', { status: 'underway', passengerCount: 1 }, LEFT],
        ['already cancelled', { status: 'ready', booking: CANCELLED }, ALREADY_CANCELLED],
        ['already cancelled, on the water', { status: 'underway', booking: CANCELLED }, ALREADY_CANCELLED],
        ['cancelled with its trip', { status: 'cancelled', booking: CANCELLED_WITH_TRIP }, ALREADY_CANCELLED],
        // Nobody of it can count as absent.
        ['without a ticket, on the water', { status: 'underway', ticketCount: 0 }, null],
    ])('%s', (_state, state, expected) => {
        expect(bookingActionBlock(situation(state), 'cancel')).toBe(expected);
    });
});

type Rule = [state: Parameters<typeof situation>[0], expected: string | null];

/** By action, with what else it depends on. */
const RULES: Record<string, { ask: (state: BookingSituation) => string | null; rules: Rule[] }> = {
    delete: {
        ask: (state) => bookingActionBlock(state, 'delete'),
        rules: [
            [{ ticketCount: 0 }, null],
            [{ ticketCount: 0, status: 'completed' }, null],
            [{ ticketCount: 1 }, 'programsControlAdmin.deleteLockedByTickets'],
            [{ ticketCount: 0, passengerCount: 1 }, CANCEL_ON_BOARD],
            [{ ticketCount: 0, booking: CANCELLED }, ALREADY_CANCELLED],
        ],
    },
    'restore, with seats left': {
        ask: (state) => bookingActionBlock(state, 'restore', { tripBlock: null }),
        rules: [
            [{ booking: CANCELLED }, null],
            [{ booking: CANCELLED, status: 'underway' }, null],
            [{ booking: CANCELLED_WITH_TRIP, status: 'cancelled' }, RESTORE_TRIP],
            [{}, 'programsControlAdmin.bookingNotCancelled'],
        ],
    },
    'restore, on a full trip': {
        ask: (state) => bookingActionBlock(state, 'restore', { tripBlock: FULL }),
        rules: [
            [{ booking: CANCELLED }, FULL],
            [{ booking: CANCELLED_WITH_TRIP }, RESTORE_TRIP],
        ],
    },
    'confirm, on a full trip': {
        ask: (state) => bookingActionBlock(state, 'confirm', { tripBlock: FULL, nowMs: NOW }),
        rules: [
            // It still holds its seats.
            [{ booking: { confirmation_expires_at: HELD } }, null],
            [{ booking: { confirmation_expires_at: EXPIRED } }, FULL],
            [{ booking: { ...CANCELLED, confirmation_expires_at: HELD } }, ALREADY_CANCELLED],
        ],
    },
    'confirm, with seats left': {
        ask: (state) => bookingActionBlock(state, 'confirm', { tripBlock: null, nowMs: NOW }),
        rules: [[{ booking: { confirmation_expires_at: EXPIRED } }, null]],
    },
    changeTrip: {
        ask: (state) => bookingActionBlock(state, 'changeTrip'),
        rules: [
            [{}, null],
            [{ status: 'underway' }, null],
            [{ booking: CANCELLED }, null],
            [{ passengerCount: 1 }, 'programsControlAdmin.tripLockedByCheckIn'],
            [{ booking: CANCELLED_WITH_TRIP, passengerCount: 1 }, RESTORE_TRIP],
        ],
    },
    'save, on the same trip': {
        ask: (state) => bookingActionBlock(state, 'save', { changesTrip: false }),
        rules: [
            [{}, null],
            [{ status: 'completed', passengerCount: 1 }, null],
            [{ booking: CANCELLED }, 'programsControlAdmin.saveLockedByCancellation'],
            [{ booking: CANCELLED_WITH_TRIP }, RESTORE_TRIP],
        ],
    },
    'save, on another trip': {
        ask: (state) => bookingActionBlock(state, 'save', { changesTrip: true }),
        rules: [
            [{ booking: CANCELLED }, null],
            [{ booking: CANCELLED_WITH_TRIP }, RESTORE_TRIP],
        ],
    },
    editTicket: {
        ask: (state) => bookingActionBlock(state, 'editTicket'),
        rules: [
            [{ status: 'underway', passengerCount: 1 }, null],
            [{ booking: CANCELLED }, RESTORE_BOOKING],
            [{ booking: CANCELLED_WITH_TRIP }, RESTORE_TRIP],
        ],
    },
    'addTicket, with a seat left': {
        ask: (state) => bookingActionBlock(state, 'addTicket', { isTripFull: false, nowMs: NOW }),
        rules: [
            [{}, null],
            [{ passengerCount: 1 }, TICKETS_ON_BOARD],
            [{ booking: CANCELLED }, RESTORE_BOOKING],
            [{ booking: CANCELLED_WITH_TRIP }, RESTORE_TRIP],
        ],
    },
    'addTicket, on a full trip': {
        ask: (state) => bookingActionBlock(state, 'addTicket', { isTripFull: true, nowMs: NOW }),
        rules: [
            [{}, FULL],
            [{ booking: { confirmation_expires_at: HELD } }, FULL],
            // It holds no seat, so its new ticket takes none.
            [{ booking: { confirmation_expires_at: EXPIRED } }, null],
            [{ passengerCount: 1 }, TICKETS_ON_BOARD],
        ],
    },
    removeTicket: {
        ask: (state) => bookingActionBlock(state, 'removeTicket'),
        rules: [
            [{}, null],
            [{ status: 'underway' }, null],
            [{ ticketCount: 1 }, null],
            // The last ticket cancels the booking.
            [{ ticketCount: 1, status: 'underway' }, LEFT],
            [{ ticketCount: 1, status: 'cancelled' }, TRIP_CANCELLED],
            [{ passengerCount: 1 }, TICKETS_ON_BOARD],
            [{ booking: CANCELLED }, RESTORE_BOOKING],
            [{ booking: CANCELLED_WITH_TRIP }, RESTORE_TRIP],
        ],
    },
};

describe.each(Object.entries(RULES))('%s', (_action, { ask, rules }) => {
    it.each(rules)('%j: %s', (state, expected) => {
        expect(ask(situation(state))).toBe(expected);
    });
});

describe('what staff read', () => {
    it('adds why the check-in cannot be undone', () => {
        const reasons = (status: string) =>
            bookingActionReasons(situation({ status, passengerCount: 1 }), 'changeTrip');

        expect(reasons('ready')).toEqual(['programsControlAdmin.tripLockedByCheckIn']);
        expect(reasons('completed')).toEqual([
            'programsControlAdmin.tripLockedByCheckIn',
            'programsControlAdmin.undoBlockedByArrival',
        ]);
        expect(reasons('cancelled')).toEqual([
            'programsControlAdmin.tripLockedByCheckIn',
            'programsControlAdmin.undoBlockedByCancellation',
        ]);
    });

    it('says nothing more about another reason, and nothing about what is possible', () => {
        expect(bookingActionReasons(situation({ status: 'completed', passengerCount: 1 }), 'cancel')).toEqual([LEFT]);
        expect(bookingActionReasons(situation(), 'cancel')).toEqual([]);
    });
});

it.each([
    [null, false],
    [undefined, false],
    [' ', false],
    ['2026-06-15T12:00:00Z', true],
])('is cancelled since %j: %s', (deletedAt, expected) => {
    expect(isBookingCancelled(deletedAt)).toBe(expected);
});

describe('from the rows of the device', () => {
    const rows = {
        bookings: [
            { id: 'booking-1', trip_id: 'trip-1', deleted_at: null },
            { id: 'without-trip', trip_id: null, deleted_at: null },
        ],
        tickets: [{ booking_id: 'booking-1' }, { booking_id: 'booking-1' }, { booking_id: 'other' }],
        // Two devices boarded the same guest.
        passengers: [
            { id: 'p1', booking_id: 'booking-1', booking_ticket_id: 't1' },
            { id: 'p2', booking_id: 'booking-1', booking_ticket_id: 't1' },
            { id: 'p3', booking_id: null, booking_ticket_id: null },
        ],
        voyages: [
            { id: 'v0', trip_id: null, status: 'underway' },
            { id: 'v1', trip_id: 'trip-1', status: 'ready' },
        ],
    };

    it('counts the tickets and the people on board of the booking, and finds its departure', () => {
        expect(bookingSituation('booking-1', rows)).toEqual({
            booking: rows.bookings[0],
            voyage: rows.voyages[1],
            ticketCount: 2,
            passengerCount: 1,
        });
    });

    it('takes no departure whose trip was deleted for the one of a booking without a trip', () => {
        expect(bookingSituation('without-trip', rows)?.voyage).toBeNull();
    });

    it('is null for a booking that is gone', () => {
        expect(bookingSituation('gone', rows)).toBeNull();
    });
});
