import { describe, expect, it } from 'vitest';
import {
    absenceRate,
    computeTripAttendance,
    emptyAttendanceCounts,
    ticketsWithoutPassenger,
} from '../../utilities/booking-attendance';

const DEPARTURE = '2026-07-10T18:00:00Z';

function booking(id: string, overrides: Record<string, string | null> = {}) {
    return { id, deleted_at: null, cancelled_by: null, cancelled_by_voyage_id: null, ...overrides };
}

describe('ticketsWithoutPassenger', () => {
    const tickets = ['t1', 't2', 't3'].map((id) => ({ id, booking_id: 'b1' }));

    it('returns the exact tickets that did not board', () => {
        const passengers = [{ booking_id: 'b1', booking_ticket_id: 't2' }];

        expect(ticketsWithoutPassenger(tickets, passengers).map((row) => row.id)).toEqual(['t1', 't3']);
    });

    it('counts passengers recorded without a ticket against their own booking only', () => {
        const passengers = [
            { booking_id: 'b1', booking_ticket_id: null },
            { booking_id: 'b1', booking_ticket_id: null },
            { booking_id: 'b2', booking_ticket_id: null },
            { booking_id: null, booking_ticket_id: null },
        ];

        expect(ticketsWithoutPassenger(tickets, passengers).map((row) => row.id)).toEqual(['t3']);
    });
});

describe('computeTripAttendance', () => {
    it('splits a partial group into present and absent once departed', () => {
        const input = {
            departureAt: DEPARTURE,
            bookings: [booking('b1')],
            tickets: ['t1', 't2', 't3', 't4'].map((id) => ({ id, booking_id: 'b1' })),
            passengers: [
                { booking_id: 'b1', booking_ticket_id: 't1' },
                { booking_id: 'b1', booking_ticket_id: 't2' },
            ],
        };

        expect(computeTripAttendance({ ...input, hasDeparted: true })).toMatchObject({
            present: 2,
            absent: 2,
        });
        expect(computeTripAttendance({ ...input, hasDeparted: false })).toEqual(
            emptyAttendanceCounts(),
        );
    });

    it('attributes cancellations and never counts them as absences', () => {
        const bookings = [
            booking('late', { deleted_at: '2026-07-09T18:00:01Z', cancelled_by: 'customer' }),
            booking('early', { deleted_at: '2026-07-09T18:00:00Z', cancelled_by: 'customer' }),
            booking('staff', { deleted_at: '2026-07-10T17:00:00Z', cancelled_by: 'staff' }),
            booking('old-trip', { deleted_at: '2026-07-01T00:00:00Z', cancelled_by_voyage_id: 'v1' }),
            booking('old', { deleted_at: '2026-07-01T00:00:00Z' }),
        ];

        expect(
            computeTripAttendance({
                departureAt: DEPARTURE,
                hasDeparted: true,
                bookings,
                tickets: bookings.map((row) => ({ id: `t-${row.id}`, booking_id: row.id })),
                passengers: [],
            }),
        ).toEqual({
            present: 0,
            absent: 0,
            cancelledByCustomer: 2,
            cancelledLate: 1,
            cancelledByUs: 2,
            cancelledUnknown: 1,
        });
    });
});

it('absenceRate is null when nobody was expected', () => {
    expect(absenceRate(emptyAttendanceCounts())).toBeNull();
    expect(absenceRate({ ...emptyAttendanceCounts(), present: 3, absent: 1 })).toBe(0.25);
});
