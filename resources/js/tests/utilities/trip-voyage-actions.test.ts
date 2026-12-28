import { describe, expect, it } from 'vitest';
import {
    hasDeparted,
    isBeforeDeparture,
    isDepartureOffered,
    isTripFinished,
    voyageActionBlock,
    type VoyageAction,
} from '../../utilities/trip-voyage';
import tripRestoration from '../../../../tests/Fixtures/trip-restoration-cases.json';

const TIMEZONE = 'America/Toronto';
const LEFT = 'programsControl.departureAlreadyLeft';
const FINISHED = 'programsControl.departureFinished';
const NOT_ON_WATER = 'programsControl.arrivalNotOnWater';
const NOT_CANCELLED = 'programsControl.uncancelTripBlocked';
const NOT_ARRIVED = 'programsControl.revertArriveGone';
const CANNOT_CANCEL = 'programsControl.cancelTripBlocked';

const trip = { scheduled_departure_at: '2026-06-15T18:00:00Z' };
const at = (time: string) => ({ trip, timezone: TIMEZONE, nowMs: Date.parse(time) });
const onTime = at('2026-06-15T17:55:00Z');

type Voyage = { status: string; trip_id: string | null } | null;

const STATUSES = ['none', 'draft', 'ready', 'underway', 'completed', 'cancelled'] as const;
/** Null where the action is possible, else the text that says why not. In the order of the statuses above. */
const beforeDeparture = (left: string, finished = left) => [null, null, null, left, finished, finished];

const RULES: Record<
    Exclude<VoyageAction, 'removePassenger'> | `removePassenger, ${string}`,
    { ask: (voyage: Voyage) => string | null; expected: (string | null)[] }
> = {
    depart: { ask: (voyage) => voyageActionBlock(voyage, 'depart'), expected: beforeDeparture(LEFT, FINISHED) },
    cancel: { ask: (voyage) => voyageActionBlock(voyage, 'cancel'), expected: beforeDeparture(CANNOT_CANCEL) },
    addBooking: {
        ask: (voyage) => voyageActionBlock(voyage, 'addBooking'),
        expected: beforeDeparture('programsControl.walkInTripLeft', 'programsControl.walkInTripFinished'),
    },
    removeBooking: {
        ask: (voyage) => voyageActionBlock(voyage, 'removeBooking'),
        expected: [
            ...[null, null, null],
            'programsControl.cancelBookingAfterDeparture',
            'programsControl.cancelBookingAfterDeparture',
            'programsControl.cancelBookingTripCancelled',
        ],
    },
    releaseSeats: {
        ask: (voyage) => voyageActionBlock(voyage, 'releaseSeats', onTime),
        expected: beforeDeparture(LEFT, FINISHED),
    },
    delete: { ask: (voyage) => voyageActionBlock(voyage, 'delete'), expected: beforeDeparture(LEFT, FINISHED) },
    arrive: {
        ask: (voyage) => voyageActionBlock(voyage, 'arrive'),
        expected: [NOT_ON_WATER, NOT_ON_WATER, NOT_ON_WATER, null, NOT_ON_WATER, NOT_ON_WATER],
    },
    revertDeparture: {
        ask: (voyage) => voyageActionBlock(voyage, 'revertDeparture'),
        expected: [NOT_ON_WATER, NOT_ON_WATER, NOT_ON_WATER, null, 'programsControl.revertDepartArrived', NOT_ON_WATER],
    },
    revertArrival: {
        ask: (voyage) => voyageActionBlock(voyage, 'revertArrival'),
        expected: [NOT_ARRIVED, NOT_ARRIVED, NOT_ARRIVED, NOT_ARRIVED, null, NOT_ARRIVED],
    },
    uncancel: {
        ask: (voyage) => voyageActionBlock(voyage, 'uncancel', onTime),
        expected: [NOT_CANCELLED, NOT_CANCELLED, NOT_CANCELLED, NOT_CANCELLED, NOT_CANCELLED, null],
    },
    edit: { ask: (voyage) => voyageActionBlock(voyage, 'edit'), expected: [null, null, null, null, FINISHED, FINISHED] },
    correctTimes: {
        ask: (voyage) => voyageActionBlock(voyage, 'correctTimes'),
        expected: [null, null, null, null, null, FINISHED],
    },
    board: { ask: (voyage) => voyageActionBlock(voyage, 'board'), expected: [null, null, null, null, FINISHED, FINISHED] },
    undoCheckIn: {
        ask: (voyage) => voyageActionBlock(voyage, 'undoCheckIn'),
        expected: [
            ...[null, null, null, null],
            'programsControlAdmin.undoBlockedByArrival',
            'programsControlAdmin.undoBlockedByCancellation',
        ],
    },
    'removePassenger, with a booking': {
        ask: (voyage) => voyageActionBlock(voyage, 'removePassenger', { booking_id: 'booking-1' }),
        expected: [null, null, null, null, FINISHED, FINISHED],
    },
    'removePassenger, without a booking': {
        ask: (voyage) => voyageActionBlock(voyage, 'removePassenger', { booking_id: null }),
        expected: beforeDeparture(LEFT, FINISHED),
    },
};

function voyageOf(status: (typeof STATUSES)[number], trip_id: string | null = 'trip-1'): Voyage {
    return status === 'none' ? null : { status, trip_id };
}

describe.each(Object.entries(RULES))('%s', (_action, { ask, expected }) => {
    it.each(STATUSES.map((status, index) => ({ status, block: expected[index] })))(
        '$status: $block',
        ({ status, block }) => {
            expect(ask(voyageOf(status))).toBe(block);
        },
    );
});

describe.each([
    { trip_id: null, before: 'programsControlAdmin.voyageWithoutTrip' },
    { trip_id: 'trip-1', before: null },
])('a departure on the trip $trip_id', ({ trip_id, before }) => {
    it.each(['depart', 'cancel'] as const)('says whether it can %s', (action) => {
        expect(voyageActionBlock(voyageOf('ready', trip_id), action)).toBe(before);
    });

    it('is deleted once cancelled only when its trip is gone, and restored only when it is not', () => {
        const cancelled = voyageOf('cancelled', trip_id);

        expect(voyageActionBlock(cancelled, 'delete')).toBe(trip_id === null ? null : FINISHED);
        expect(voyageActionBlock(cancelled, 'uncancel', onTime)).toBe(
            trip_id === null ? 'programsControlAdmin.cancelledVoyageWithoutTrip' : null,
        );
    });
});

it('does not restore a trip that the device does not have', () => {
    expect(voyageActionBlock(voyageOf('cancelled'), 'uncancel', { ...onTime, trip: null })).toBe(
        'programsControlAdmin.cancelledVoyageWithoutTrip',
    );
});

describe('the actions that depend on the time', () => {
    it.each([
        { now: '2026-06-15T17:54:59Z', block: 'programsControl.releaseSeatsTooEarly' },
        { now: '2026-06-15T17:55:00Z', block: null },
        { now: '2026-06-15T18:10:00Z', block: null },
    ])('gives away seats from 5 minutes before the departure: $now', ({ now, block }) => {
        expect(voyageActionBlock(null, 'releaseSeats', at(now))).toBe(block);
    });

    it.each(tripRestoration.cases)(
        'restores a trip when the server does: $name',
        ({ departure, timezone, now, restorable }) => {
            const moment = {
                trip: { scheduled_departure_at: new Date(departure) },
                timezone,
                nowMs: Date.parse(now),
            };

            expect(voyageActionBlock(voyageOf('cancelled'), 'uncancel', moment)).toBe(
                restorable ? null : 'programsControl.uncancelTripDayOver',
            );
        },
    );
});

it('names each moment of a trip once: a cancelled one is neither before its departure nor departed', () => {
    const statusesWhere = (test: (voyage: Voyage) => boolean) => STATUSES.filter((status) => test(voyageOf(status)));

    expect(statusesWhere(isBeforeDeparture)).toEqual(['none', 'draft', 'ready']);
    expect(statusesWhere(isDepartureOffered)).toEqual(['ready']);
    expect(statusesWhere(hasDeparted)).toEqual(['underway', 'completed']);
    expect(statusesWhere(isTripFinished)).toEqual(['completed', 'cancelled']);
});
