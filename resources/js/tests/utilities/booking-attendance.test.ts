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

    it('matches passengers recorded without a ticket to released tickets first', () => {
        const released = [tickets[0], { ...tickets[1], released_at: '2026-07-10T17:55:00Z' }];
        const passengers = [{ booking_id: 'b1', booking_ticket_id: null }];

        expect(ticketsWithoutPassenger(released, passengers).map((row) => row.id)).toEqual(['t1']);
    });
});

describe('computeTripAttendance', () => {
    it('counts an absent guest as present once a device that was offline adds them after the arrival', () => {
        const trip = {
            departureAt: DEPARTURE,
            hasDeparted: true,
            bookings: [booking('b1')],
            tickets: ['t1', 't2'].map((id) => ({ id, booking_id: 'b1' })),
        };

        expect(computeTripAttendance({ ...trip, passengers: [] })).toMatchObject({ present: 0, absent: 2 });
        expect(
            computeTripAttendance({ ...trip, passengers: [{ id: 'p1', booking_id: 'b1', booking_ticket_id: 't1' }] }),
        ).toMatchObject({ present: 1, absent: 1 });
    });

    it('counts a released seat as absent, unless its guest was readmitted', () => {
        const releasedAt = '2026-07-10T17:55:00Z';

        expect(
            computeTripAttendance({
                departureAt: DEPARTURE,
                hasDeparted: true,
                bookings: [booking('b1')],
                tickets: ['t1', 't2'].map((id) => ({ id, booking_id: 'b1', released_at: releasedAt })),
                passengers: [{ id: 'p2', booking_id: 'b1', booking_ticket_id: 't1' }],
            }),
        ).toEqual({ ...emptyAttendanceCounts(), present: 1, absent: 1 });
    });

    it('counts a guest whom two devices boarded once', () => {
        expect(
            computeTripAttendance({
                departureAt: DEPARTURE,
                hasDeparted: true,
                bookings: [booking('b1')],
                tickets: ['t1', 't2'].map((id) => ({ id, booking_id: 'b1' })),
                passengers: ['p1', 'p2'].map((id) => ({ id, booking_id: 'b1', booking_ticket_id: 't1' })),
            }),
        ).toMatchObject({ present: 1, absent: 1 });
    });

    it('splits a partial group into present and absent once departed', () => {
        const input = {
            departureAt: DEPARTURE,
            bookings: [booking('b1')],
            tickets: ['t1', 't2', 't3', 't4'].map((id) => ({ id, booking_id: 'b1' })),
            passengers: [
                { id: 'p3', booking_id: 'b1', booking_ticket_id: 't1' },
                { id: 'p4', booking_id: 'b1', booking_ticket_id: 't2' },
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

it('counts whoever boarded as present, whatever became of their booking', () => {
    const input = {
        departureAt: DEPARTURE,
        bookings: [
            booking('cancelled', { deleted_at: '2026-07-10T17:50:00Z', cancelled_by: 'customer' }),
            booking('reduced'),
        ],
        tickets: [
            { id: 't1', booking_id: 'cancelled' },
            { id: 't2', booking_id: 'cancelled' },
            { id: 't3', booking_id: 'reduced' },
        ],
        passengers: [
            { id: 'p5', booking_id: 'cancelled', booking_ticket_id: 't1' },
            { id: 'p6', booking_id: 'reduced', booking_ticket_id: 't3' },
            // Their ticket was removed, or their booking moved to another trip.
            { id: 'p7', booking_id: 'reduced', booking_ticket_id: null },
            { id: 'p8', booking_id: null, booking_ticket_id: null },
        ],
    };

    expect(computeTripAttendance({ ...input, hasDeparted: true })).toEqual({
        ...emptyAttendanceCounts(),
        present: 4,
        cancelledByCustomer: 1,
        cancelledLate: 1,
    });
    expect(computeTripAttendance({ ...input, hasDeparted: false })).toEqual({
        ...emptyAttendanceCounts(),
        cancelledByCustomer: 2,
        cancelledLate: 2,
    });
});

it('counts a booking that was never confirmed only for whoever boarded', () => {
    const unconfirmed = { confirmation_expires_at: '2026-07-10T17:30:00Z' };

    expect(
        computeTripAttendance({
            departureAt: DEPARTURE,
            hasDeparted: true,
            bookings: [
                booking('b1', unconfirmed),
                booking('b2', { ...unconfirmed, deleted_at: '2026-07-10T17:00:00Z', cancelled_by: 'staff' }),
            ],
            tickets: [
                { id: 't1', booking_id: 'b1' },
                { id: 't2', booking_id: 'b1' },
                { id: 't3', booking_id: 'b2' },
            ],
            passengers: [{ id: 'p9', booking_id: 'b1', booking_ticket_id: 't1' }],
        }),
    ).toEqual({ ...emptyAttendanceCounts(), present: 1 });
});

it('absenceRate is null when nobody was expected', () => {
    expect(absenceRate(emptyAttendanceCounts())).toBeNull();
    expect(absenceRate({ ...emptyAttendanceCounts(), present: 3, absent: 1 })).toBe(0.25);
});
