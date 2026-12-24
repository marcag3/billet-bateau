import { describe, expect, it } from 'vitest';
import {
    addDaysToYmd,
    computeControlPanelDayStatsFromCards,
    CONTROL_PANEL_STATUS_COLOR,
    controlPanelDepartureCounts,
    controlPanelStatChipStyle,
    controlPanelTripDisplayStatusColor,
    hasControlPanelTripDeparted,
    normalizeCalendarYmd,
    parseRouteDateYmdOrToday,
    isControlPanelTripFinished,
    resolveControlPanelDepartedAssignmentLabels,
    resolveControlPanelTripDisplayStatus,
    todayLocalDateYmd,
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

    it('todayLocalDateYmd returns YYYY-MM-DD', () => {
        expect(todayLocalDateYmd()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('normalizeCalendarYmd accepts ISO and Quasar day hashes', () => {
        expect(normalizeCalendarYmd('2026-06-28')).toBe('2026-06-28');
        expect(normalizeCalendarYmd('2026/06/28')).toBe('2026-06-28');
        expect(normalizeCalendarYmd('')).toBeNull();
        expect(normalizeCalendarYmd('not-a-date')).toBeNull();
    });

    it('parseRouteDateYmdOrToday falls back to today for invalid values', () => {
        expect(parseRouteDateYmdOrToday('2026/06/28')).toBe('2026-06-28');
        expect(parseRouteDateYmdOrToday(undefined)).toBe(todayLocalDateYmd());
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

    it('controlPanelTripDisplayStatusColor matches boat outline and stat chips', () => {
        expect(controlPanelTripDisplayStatusColor('scheduled')).toBe(
            CONTROL_PANEL_STATUS_COLOR.scheduled,
        );
        expect(controlPanelTripDisplayStatusColor('boarding')).toBe(
            CONTROL_PANEL_STATUS_COLOR.boarding,
        );
        expect(controlPanelTripDisplayStatusColor('on_water')).toBe(
            CONTROL_PANEL_STATUS_COLOR.on_water,
        );
        expect(controlPanelTripDisplayStatusColor('returned')).toBe(
            CONTROL_PANEL_STATUS_COLOR.returned,
        );
        expect(controlPanelStatChipStyle('booked')).toEqual({
            color: CONTROL_PANEL_STATUS_COLOR.scheduled,
        });
        expect(controlPanelStatChipStyle('onWater')).toEqual({
            color: CONTROL_PANEL_STATUS_COLOR.on_water,
        });
        expect(controlPanelStatChipStyle('returned')).toEqual({
            color: CONTROL_PANEL_STATUS_COLOR.returned,
        });
        expect(controlPanelStatChipStyle('totalPassengers')).toEqual({
            color: CONTROL_PANEL_STATUS_COLOR.totalPassengers,
        });
        expect(controlPanelStatChipStyle('places')).toEqual({
            color: CONTROL_PANEL_STATUS_COLOR.places,
        });
    });

    it('isControlPanelTripFinished is true for completed or cancelled voyages', () => {
        expect(isControlPanelTripFinished(null)).toBe(false);
        expect(isControlPanelTripFinished({ status: 'underway' })).toBe(false);
        expect(isControlPanelTripFinished({ status: 'completed' })).toBe(true);
        expect(isControlPanelTripFinished({ status: 'cancelled' })).toBe(true);
    });

    it('resolveControlPanelTripDisplayStatus maps voyage lifecycle to display buckets', () => {
        expect(resolveControlPanelTripDisplayStatus(null)).toBe('scheduled');
        expect(resolveControlPanelTripDisplayStatus({ status: 'draft' })).toBe('scheduled');
        expect(resolveControlPanelTripDisplayStatus({ status: 'ready' })).toBe('boarding');
        expect(resolveControlPanelTripDisplayStatus({ status: 'underway' })).toBe('on_water');
        expect(resolveControlPanelTripDisplayStatus({ status: 'completed' })).toBe('returned');
        expect(resolveControlPanelTripDisplayStatus({ status: 'cancelled' })).toBe('cancelled');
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
});
