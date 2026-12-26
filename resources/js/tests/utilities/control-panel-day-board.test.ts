import { describe, expect, it } from 'vitest';
import {
    addDaysToYmd,
    computeControlPanelDayStatsFromCards,
    controlPanelDepartureCounts,
    controlPanelOpeningTripId,
    controlPanelTripNames,
    hasControlPanelTripDeparted,
    normalizeCalendarYmd,
    isControlPanelTripFinished,
    nextTripDateYmd,
    isTripLate,
    plannedDepartureTimes,
    resolveControlPanelDepartedAssignmentLabels,
    voyageArrivedOnDateYmd,
} from '../../utilities/control-panel-day-board';

describe('control-panel-day-board', () => {
    it('addDaysToYmd shifts calendar days', () => {
        expect(addDaysToYmd('2026-06-01', 1)).toBe('2026-06-02');
        expect(addDaysToYmd('2026-06-01', -1)).toBe('2026-05-31');
    });

    it('voyageArrivedOnDateYmd matches local arrival day', () => {
        expect(
            voyageArrivedOnDateYmd(
                {
                    id: 'v1',
                    trip_id: 't1',
                    arrived_at: '2026-06-05T18:00:00.000Z',
                },
                '2026-06-05',
                'America/Toronto',
            ),
        ).toBe(true);
        expect(
            voyageArrivedOnDateYmd(
                { id: 'v1', trip_id: 't1', arrived_at: null },
                '2026-06-05',
                'America/Toronto',
            ),
        ).toBe(false);
    });

    it('normalizeCalendarYmd accepts ISO and Quasar day hashes of real dates only', () => {
        expect(normalizeCalendarYmd('2026-06-28')).toBe('2026-06-28');
        expect(normalizeCalendarYmd('2026/06/28')).toBe('2026-06-28');
        expect(normalizeCalendarYmd('')).toBeNull();
        expect(normalizeCalendarYmd('not-a-date')).toBeNull();
        expect(normalizeCalendarYmd('2026-02-31')).toBeNull();
    });

    it('computeControlPanelDayStatsFromCards aggregates booked, on-water, returned, and places without double-counting', () => {
        expect(
            computeControlPanelDayStatsFromCards(
                [
                    {
                        activeBookedCount: 2,
                        passengers: [{}, {}],
                        activePendingBookingGroups: [],
                        trip: { capacity: 12 },
                        voyage: {
                            id: 'v1',
                            trip_id: 't1',
                            status: 'completed',
                            arrived_at: '2026-06-05T18:00:00.000Z',
                        },
                    },
                    {
                        activeBookedCount: 1,
                        passengers: [{}],
                        activePendingBookingGroups: [],
                        trip: { capacity: 8 },
                        voyage: {
                            id: 'v2',
                            trip_id: 't2',
                            status: 'underway',
                            arrived_at: null,
                        },
                    },
                ],
                '2026-06-05',
            ),
        ).toEqual({
            booked: 0,
            checkedIn: 0,
            onWater: 1,
            returned: 2,
            totalPassengers: 3,
            places: 20,
        });
    });

    it('computeControlPanelDayStatsFromCards counts returned from completed status, not arrival date', () => {
        expect(
            computeControlPanelDayStatsFromCards(
                [
                    {
                        activeBookedCount: 1,
                        passengers: [{}, {}],
                        activePendingBookingGroups: [],
                        trip: { capacity: 10 },
                        voyage: {
                            id: 'v1',
                            trip_id: 't1',
                            status: 'completed',
                            arrived_at: '2026-06-06T12:00:00.000Z',
                        },
                    },
                ],
                '2026-06-05',
            ),
        ).toEqual({
            booked: 0,
            checkedIn: 0,
            onWater: 0,
            returned: 2,
            totalPassengers: 2,
            places: 10,
        });
    });

    it('computeControlPanelDayStatsFromCards counts all tickets when no voyage exists', () => {
        expect(
            computeControlPanelDayStatsFromCards(
                [
                    {
                        activeBookedCount: 4,
                        passengers: [],
                        activePendingBookingGroups: [],
                        trip: { capacity: 20 },
                        voyage: null,
                    },
                ],
                '2026-06-05',
            ),
        ).toEqual({
            booked: 4,
            checkedIn: 0,
            onWater: 0,
            returned: 0,
            totalPassengers: 4,
            places: 20,
        });
    });

    it('computeControlPanelDayStatsFromCards splits boarding passengers and pending tickets into checked-in and booked', () => {
        expect(
            computeControlPanelDayStatsFromCards(
                [
                    {
                        activeBookedCount: 3,
                        passengers: [{}, {}],
                        activePendingBookingGroups: [{ ticketCount: 1 }],
                        trip: { capacity: 10 },
                        voyage: {
                            id: 'v1',
                            trip_id: 't1',
                            status: 'ready',
                            arrived_at: null,
                        },
                    },
                ],
                '2026-06-05',
            ),
        ).toEqual({
            booked: 1,
            checkedIn: 2,
            onWater: 0,
            returned: 0,
            totalPassengers: 3,
            places: 10,
        });
    });

    it('computeControlPanelDayStatsFromCards excludes soft-deleted bookings from all buckets', () => {
        expect(
            computeControlPanelDayStatsFromCards(
                [
                    {
                        activeBookedCount: 0,
                        passengers: [{}],
                        activePendingBookingGroups: [],
                        trip: { capacity: 10 },
                        voyage: {
                            id: 'v1',
                            trip_id: 't1',
                            status: 'underway',
                            arrived_at: null,
                        },
                    },
                ],
                '2026-06-05',
            ),
        ).toEqual({
            booked: 0,
            checkedIn: 0,
            onWater: 1,
            returned: 0,
            totalPassengers: 1,
            places: 10,
        });
    });

    it('computeControlPanelDayStatsFromCards counts active bookings on cancelled voyages', () => {
        expect(
            computeControlPanelDayStatsFromCards(
                [
                    {
                        activeBookedCount: 3,
                        passengers: [],
                        activePendingBookingGroups: [],
                        trip: { capacity: 10 },
                        voyage: {
                            id: 'v1',
                            trip_id: 't1',
                            status: 'cancelled',
                            arrived_at: null,
                        },
                    },
                ],
                '2026-06-05',
            ),
        ).toEqual({
            booked: 3,
            checkedIn: 0,
            onWater: 0,
            returned: 0,
            totalPassengers: 3,
            places: 10,
        });
    });

    it('computeControlPanelDayStatsFromCards ignores null or invalid trip capacity', () => {
        expect(
            computeControlPanelDayStatsFromCards(
                [
                    {
                        activeBookedCount: 0,
                        passengers: [],
                        activePendingBookingGroups: [],
                        trip: { capacity: null },
                        voyage: null,
                    },
                    {
                        activeBookedCount: 0,
                        passengers: [],
                        activePendingBookingGroups: [],
                        trip: { capacity: 6.9 },
                        voyage: null,
                    },
                ],
                '2026-06-05',
            ),
        ).toEqual({
            booked: 0,
            checkedIn: 0,
            onWater: 0,
            returned: 0,
            totalPassengers: 0,
            places: 6,
        });
    });

    it('controlPanelDepartureCounts expects a boarded passenger whose booking was cancelled', () => {
        const card = {
            voyage: { status: 'ready' },
            bookedCount: 0,
            activeBookedCount: 0,
            passengers: [{ id: 'p1', booking_id: 'cancelled-booking' }],
            pendingBookingGroups: [],
        };

        expect(controlPanelDepartureCounts(card)).toEqual({ boarded: 1, expected: 1 });
    });

    it('isControlPanelTripFinished is true for completed or cancelled voyages', () => {
        expect(isControlPanelTripFinished(null)).toBe(false);
        expect(isControlPanelTripFinished({ status: 'underway' })).toBe(false);
        expect(isControlPanelTripFinished({ status: 'completed' })).toBe(true);
        expect(isControlPanelTripFinished({ status: 'cancelled' })).toBe(true);
    });

    it('hasControlPanelTripDeparted is true after departure has started', () => {
        expect(hasControlPanelTripDeparted(null)).toBe(false);
        expect(hasControlPanelTripDeparted({ status: 'draft' })).toBe(false);
        expect(hasControlPanelTripDeparted({ status: 'ready' })).toBe(false);
        expect(hasControlPanelTripDeparted({ status: 'underway' })).toBe(true);
        expect(hasControlPanelTripDeparted({ status: 'completed' })).toBe(true);
        expect(hasControlPanelTripDeparted({ status: 'cancelled' })).toBe(true);
    });

    it('resolveControlPanelDepartedAssignmentLabels joins boat and guide names', () => {
        expect(
            resolveControlPanelDepartedAssignmentLabels(
                ['boat-a', 'boat-b'],
                ['guide-x'],
                { 'boat-a': 'Alpha', 'boat-b': 'Beta' },
                { 'guide-x': 'Alex' },
            ),
        ).toEqual({
            boatLabel: 'Alpha, Beta',
            guideLabel: 'Alex',
        });
        expect(
            resolveControlPanelDepartedAssignmentLabels([], [], {}, {}),
        ).toEqual({
            boatLabel: '—',
            guideLabel: '—',
        });
    });

    it('controlPanelTripNames tells apart the trips that leave at the same time', () => {
        const trip = (id: string, time: string, product_name: string) => ({
            id,
            product_name,
            scheduled_departure_at: `2026-06-15T${time}:00Z`,
        });

        expect(
            controlPanelTripNames(
                [
                    trip('t1', '15:00', 'Rabaska'),
                    trip('t2', '18:30', 'Rabaska'),
                    trip('t3', '18:30', 'Ponton'),
                    trip('t5', '20:00', 'Rabaska'),
                    trip('t4', '20:00', 'Rabaska'),
                ],
                'America/Toronto',
                'fr',
            ),
        ).toEqual({
            t1: { name: '11 h, Rabaska', departure: '11 h' },
            t2: { name: '14 h 30, Rabaska', departure: '14 h 30, Rabaska' },
            t3: { name: '14 h 30, Ponton', departure: '14 h 30, Ponton' },
            t4: { name: '16 h, Rabaska (1/2)', departure: '16 h, Rabaska (1/2)' },
            t5: { name: '16 h, Rabaska (2/2)', departure: '16 h, Rabaska (2/2)' },
        });
    });
});

describe('controlPanelOpeningTripId', () => {
    /** Trips by departure time in UTC, in order: `[status, guests]`. */
    function openingAt(time: string, trips: Record<string, [string | null, number]>): string | null {
        const cards = Object.entries(trips).map(([departure, [status, guests]]) => ({
            trip: { id: departure, scheduled_departure_at: `2026-06-15T${departure}:00Z` },
            voyage: status === null ? null : { status },
            bookedCount: guests,
            passengers: Array.from({ length: guests }),
            pendingBookingGroups: [],
        }));
        return controlPanelOpeningTripId(cards, Date.parse(`2026-06-15T${time}:00Z`));
    }

    it('shows the next departure', () => {
        expect(
            openingAt('14:10', { '13:30': ['underway', 4], '14:30': [null, 4], '15:00': [null, 0] }),
        ).toBe('14:30');
    });

    it('shows the next departure before a later trip that already boards', () => {
        expect(openingAt('14:10', { '14:30': [null, 4], '16:00': ['ready', 1] })).toBe('14:30');
    });

    it('stays on a late trip with guests for 30 minutes', () => {
        const trips: Record<string, [string | null, number]> = { '14:00': ['ready', 4], '14:45': [null, 4] };

        expect(openingAt('14:30', trips)).toBe('14:00');
        expect(openingAt('14:31', trips)).toBe('14:45');
    });

    it('skips a trip forgotten since this morning, and a past trip without guests', () => {
        expect(
            openingAt('14:20', { '09:00': ['ready', 4], '14:00': [null, 0], '14:30': [null, 4] }),
        ).toBe('14:30');
    });

    it('shows the last trip that is not finished after the last departure, else the last one', () => {
        expect(
            openingAt('20:00', { '09:00': ['ready', 4], '17:00': ['underway', 4], '18:00': ['cancelled', 0] }),
        ).toBe('17:00');
        expect(openingAt('20:00', { '17:00': ['completed', 4], '18:00': ['completed', 4] })).toBe('18:00');
        expect(openingAt('20:00', {})).toBeNull();
    });
});

it('finds the next day with a trip', () => {
    const days = ['2026-08-30', '2026-09-05', '2026-09-06'];

    expect(nextTripDateYmd(days, '2026-08-30')).toBe('2026-09-05');
    expect(nextTripDateYmd(days, '2026-09-06')).toBeNull();
});

describe('plannedDepartureTimes', () => {
    const planned = (scheduled_departure_at: Date | string | null, locale = 'fr') =>
        plannedDepartureTimes(
            { scheduled_departure_at: '2026-06-15T15:00:00Z' },
            { scheduled_departure_at },
            'America/Toronto',
            locale,
        );

    it('has a text to read and one to hear for another time', () => {
        expect(planned('2026-06-15T15:15:00Z')).toEqual({ clock: '11:15', spoken: '11 h 15' });
        expect(planned(new Date('2026-06-15T15:15:00Z'), 'en')).toEqual({ clock: '11:15 AM', spoken: '11:15 AM' });
    });

    it('names the day when it is another one in the timezone of the program', () => {
        expect(planned('2026-06-16T15:00:00Z')).toEqual({ clock: '16 juin 11:00', spoken: '16 juin, 11 h' });
        expect(planned('2026-12-25T14:00:00Z')).toEqual({ clock: '25 déc. 09:00', spoken: '25 décembre, 9 h' });
        // 23:30 in Toronto, already the 16th in UTC.
        expect(planned('2026-06-16T03:30:00Z')?.clock).toBe('23:30');
    });

    it.each([null, '', '2026-06-15T15:00:00Z', '2026-06-15T15:00:30Z', '2026-06-15T11:00:00-04:00'])(
        'is absent for %s, which shows no other time',
        (scheduledDepartureAt) => {
            expect(planned(scheduledDepartureAt)).toBeNull();
        },
    );

    it('is absent without a departure', () => {
        expect(plannedDepartureTimes({ scheduled_departure_at: '2026-06-15T15:00:00Z' }, null, 'America/Toronto', 'fr')).toBeNull();
    });
});

describe('isTripLate', () => {
    // 11:00 in Toronto.
    const DEPARTURE = '2026-06-15T15:00:00Z';
    const isLateAt = (now: string, status: string | null = null, plannedAt: string | null = null) =>
        isTripLate(
            { scheduled_departure_at: DEPARTURE },
            status === null ? null : { status, scheduled_departure_at: plannedAt },
            Date.parse(now),
        );

    it('starts once the clock shows a later minute than the departure', () => {
        expect(isLateAt('2026-06-15T15:00:59Z')).toBe(false);
        expect(isLateAt('2026-06-15T15:01:00Z')).toBe(true);
        expect(isLateAt('2026-06-15T11:01:00-04:00')).toBe(true);
    });

    it.each([
        [null, true],
        ['draft', true],
        ['ready', true],
        ['underway', false],
        ['completed', false],
        ['cancelled', false],
    ])('of a trip whose voyage is %s: %s', (status, isLate) => {
        expect(isLateAt('2026-06-15T19:00:00Z', status)).toBe(isLate);
    });

    it('lasts on the days after a trip that never left', () => {
        expect(isLateAt('2026-06-17T12:00:00Z')).toBe(true);
    });

    it('follows the planned departure when staff set one', () => {
        expect(isLateAt('2026-06-15T15:10:00Z', 'ready', '2026-06-15T15:15:00Z')).toBe(false);
        expect(isLateAt('2026-06-15T15:16:00Z', 'ready', '2026-06-15T15:15:00Z')).toBe(true);
        expect(isLateAt('2026-06-15T14:50:00Z', 'ready', '2026-06-15T14:45:00Z')).toBe(true);
    });

    it('needs a time', () => {
        expect(isTripLate({ scheduled_departure_at: null }, null, Date.parse(DEPARTURE))).toBe(false);
    });
});
