import { describe, expect, it } from 'vitest';
import {
    addDaysToYmd,
    computeControlPanelDayStatsFromCards,
    controlPanelDepartureCounts,
    controlPanelTripNames,
    hasControlPanelTripDeparted,
    normalizeCalendarYmd,
    isControlPanelTripFinished,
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
