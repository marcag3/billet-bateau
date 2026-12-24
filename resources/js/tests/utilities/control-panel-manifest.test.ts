import { describe, expect, it } from 'vitest';
import {
    boardingExceedsCapacity,
    buildManifestSlots,
    groupTicketsByBookingId,
    isControlPanelManifestModifiable,
    isSeatReleaseOpen,
    splitUnboardedTickets,
} from '../../utilities/control-panel-manifest';

describe('control-panel-manifest', () => {
    it('groupTicketsByBookingId groups tickets and formats multi-ticket label', () => {
        expect(
            groupTicketsByBookingId([
                { id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null },
                { id: 't2', name: 'Bob', booking_id: 'b1', ticket_type_id: null },
                { id: 't3', name: 'Eve', booking_id: 'b2', ticket_type_id: null },
            ]),
        ).toEqual([
            {
                bookingId: 'b1',
                tickets: [
                    { id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null },
                    { id: 't2', name: 'Bob', booking_id: 'b1', ticket_type_id: null },
                ],
                displayName: 'Ada (2)',
                ticketCount: 2,
            },
            {
                bookingId: 'b2',
                tickets: [{ id: 't3', name: 'Eve', booking_id: 'b2', ticket_type_id: null }],
                displayName: 'Eve',
                ticketCount: 1,
            },
        ]);
    });

    it('splitUnboardedTickets separates seats still held from seats given away', () => {
        const here = { id: 't1', booking_id: 'b1', released_at: null };
        const late = { id: 't2', booking_id: 'b1', released_at: null };
        const givenAway = { id: 't3', booking_id: 'b2', released_at: '2026-07-10T17:55:00Z' };
        const readmitted = { id: 't4', booking_id: 'b2', released_at: '2026-07-10T17:55:00Z' };

        expect(
            splitUnboardedTickets(
                [here, late, givenAway, readmitted],
                [
                    { booking_id: 'b1', booking_ticket_id: 't1' },
                    { booking_id: 'b2', booking_ticket_id: 't4' },
                ],
            ),
        ).toEqual({ pending: [late], released: [givenAway] });
    });

    it('isSeatReleaseOpen starts exactly 5 minutes before departure', () => {
        const departure = '2026-07-10T18:00:00Z';

        expect(isSeatReleaseOpen(departure, Date.parse('2026-07-10T17:54:59Z'))).toBe(false);
        expect(isSeatReleaseOpen(departure, Date.parse('2026-07-10T17:55:00Z'))).toBe(true);
        expect(isSeatReleaseOpen(new Date(departure), Date.parse('2026-07-10T18:10:00Z'))).toBe(true);
        expect(isSeatReleaseOpen(null, Date.parse('2026-07-10T18:00:00Z'))).toBe(false);
    });

    describe('released seats', () => {
        const row = (id: string, bookingId: string) => ({
            id,
            name: id,
            booking_id: bookingId,
            ticket_type_id: null,
        });
        const passenger = { id: 'p1', name: 'Ada', booking_id: 'b1' } as never;
        const card = (status: string, pending: string[], released: string[]) => ({
            voyage: { id: 'v1', status } as never,
            passengers: [passenger],
            bookingTickets: [],
            pendingBookingGroups: groupTicketsByBookingId(pending.map((id) => row(id, 'b2'))),
            releasedBookingGroups: groupTicketsByBookingId(released.map((id) => row(id, 'b2'))),
        });

        it('free a seat and allow readmission while there is room', () => {
            const slots = buildManifestSlots(card('ready', ['t2'], ['t3']), 3, true);

            expect(slots.map((slot) => slot.kind)).toEqual([
                'passenger',
                'pendingBooking',
                'released',
                'empty',
            ]);
            expect(slots[2]).toMatchObject({ canCheckIn: true, tickets: [row('t3', 'b2')] });
        });

        it('cannot be readmitted once the boat is full', () => {
            const slots = buildManifestSlots(card('ready', ['t2'], ['t3']), 2, true);

            expect(slots.at(-1)).toMatchObject({ kind: 'released', canCheckIn: false });
        });

        it('count as absent after departure, with the rest of the booking', () => {
            const slots = buildManifestSlots(card('underway', ['t2'], ['t3']), 3, false);

            expect(slots.map((slot) => slot.kind)).toEqual(['passenger', 'absent']);
            expect(slots[1]).toMatchObject({ ticketCount: 2 });
        });

        it('need a free seat to board, unlike pending tickets', () => {
            const ready = card('ready', ['t2'], ['t3', 't4']);

            expect(boardingExceedsCapacity(ready, [row('t2', 'b2')], 2)).toBe(false);
            expect(boardingExceedsCapacity(ready, [row('t3', 'b2')], 2)).toBe(true);
            expect(boardingExceedsCapacity(ready, [row('t3', 'b2')], 3)).toBe(false);
            expect(boardingExceedsCapacity(ready, [row('t3', 'b2'), row('t4', 'b2')], 3)).toBe(true);
            expect(boardingExceedsCapacity(ready, [row('t3', 'b2')], null)).toBe(false);
        });

        it('compare a late check-in after departure with the people on board', () => {
            const underway = card('underway', ['t2'], ['t3']);

            expect(boardingExceedsCapacity(underway, [row('t3', 'b2')], 2)).toBe(false);
            expect(boardingExceedsCapacity(underway, [row('t3', 'b2')], 1)).toBe(true);
        });
    });

    it('buildManifestSlots shows passengers, pending bookings, and empty seats', () => {
        const slots = buildManifestSlots(
            {
                voyage: { id: 'v1', status: 'ready' } as never,
                passengers: [
                    {
                        id: 'p1',
                        name: 'Checked In',
                        booking_id: 'b1',
                        check_in_id: 'ci-1',
                    } as never,
                ],
                releasedBookingGroups: [],
                bookingTickets: [
                    { id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null },
                    { id: 't2', name: 'Bob', booking_id: 'b2', ticket_type_id: null },
                ],
                pendingBookingGroups: [
                    {
                        bookingId: 'b2',
                        tickets: [{ id: 't2', name: 'Bob', booking_id: 'b2', ticket_type_id: null }],
                        displayName: 'Bob',
                        ticketCount: 1,
                    },
                ],
            },
            4,
            true,
        );

        expect(slots[0]).toMatchObject({
            kind: 'passenger',
            bookingId: 'b1',
        });
        expect(slots.map((slot) => slot.kind)).toEqual([
            'passenger',
            'pendingBooking',
            'empty',
            'empty',
        ]);
        expect(slots[1]).toMatchObject({
            kind: 'pendingBooking',
            bookingId: 'b2',
            canCheckIn: true,
            canRemove: true,
        });
    });

    it('buildManifestSlots uses ticket count for empty seats before voyage', () => {
        const slots = buildManifestSlots(
            {
                voyage: null,
                passengers: [],
                releasedBookingGroups: [],
                bookingTickets: [
                    { id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null },
                    { id: 't2', name: 'Bob', booking_id: 'b1', ticket_type_id: null },
                    { id: 't3', name: 'Eve', booking_id: 'b2', ticket_type_id: null },
                    { id: 't4', name: 'Mia', booking_id: 'b2', ticket_type_id: null },
                ],
                pendingBookingGroups: [],
            },
            4,
            true,
        );

        expect(slots.map((slot) => slot.kind)).toEqual(['booked', 'booked']);
    });

    it('buildManifestSlots shows no empty seats when multi-ticket bookings fill capacity', () => {
        const slots = buildManifestSlots(
            {
                voyage: null,
                passengers: [],
                releasedBookingGroups: [],
                bookingTickets: [
                    { id: 't1', name: 'A', booking_id: 'b1', ticket_type_id: null },
                    { id: 't2', name: 'A', booking_id: 'b1', ticket_type_id: null },
                    { id: 't3', name: 'B', booking_id: 'b2', ticket_type_id: null },
                    { id: 't4', name: 'B', booking_id: 'b2', ticket_type_id: null },
                    { id: 't5', name: 'C', booking_id: 'b3', ticket_type_id: null },
                    { id: 't6', name: 'C', booking_id: 'b3', ticket_type_id: null },
                    { id: 't7', name: 'D', booking_id: 'b4', ticket_type_id: null },
                    { id: 't8', name: 'D', booking_id: 'b4', ticket_type_id: null },
                    { id: 't9', name: 'D', booking_id: 'b4', ticket_type_id: null },
                    { id: 't10', name: 'D', booking_id: 'b4', ticket_type_id: null },
                ],
                pendingBookingGroups: [],
            },
            10,
            true,
        );

        expect(slots.map((slot) => slot.kind)).toEqual([
            'booked',
            'booked',
            'booked',
            'booked',
        ]);
    });

    it('buildManifestSlots shows booked rows before voyage exists', () => {
        const slots = buildManifestSlots(
            {
                voyage: null,
                passengers: [],
                releasedBookingGroups: [],
                bookingTickets: [{ id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null }],
                pendingBookingGroups: [
                    {
                        bookingId: 'b1',
                        tickets: [{ id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null }],
                        displayName: 'Ada',
                        ticketCount: 1,
                    },
                ],
            },
            2,
            true,
        );

        expect(slots.map((slot) => slot.kind)).toEqual(['booked', 'empty']);
        expect(slots[0]).toMatchObject({
            kind: 'booked',
            bookingId: 'b1',
            ticketId: 't1',
            name: 'Ada',
            canCheckIn: true,
        });
    });

    it('buildManifestSlots hides check-in when manifest is locked', () => {
        const slots = buildManifestSlots(
            {
                voyage: null,
                passengers: [],
                releasedBookingGroups: [],
                bookingTickets: [{ id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null }],
                pendingBookingGroups: [],
            },
            2,
            false,
        );

        expect(slots[0]).toMatchObject({
            kind: 'booked',
            canCheckIn: false,
        });
    });

    it('buildManifestSlots shows cancelled trip bookings read-only', () => {
        const slots = buildManifestSlots(
            {
                voyage: { id: 'v1', status: 'cancelled' } as never,
                passengers: [],
                releasedBookingGroups: [],
                bookingTickets: [
                    { id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null },
                    { id: 't2', name: 'Bob', booking_id: 'b2', ticket_type_id: null },
                ],
                pendingBookingGroups: [],
            },
            4,
            false,
        );

        expect(slots.map((slot) => slot.kind)).toEqual(['booked', 'booked']);
        expect(slots[0]).toMatchObject({
            kind: 'booked',
            name: 'Ada',
            bookingId: 'b1',
            canCheckIn: false,
        });
    });

    it('buildManifestSlots shows guests who did not board as absent after departure', () => {
        const slots = buildManifestSlots(
            {
                voyage: { id: 'v1', status: 'underway' } as never,
                passengers: [
                    {
                        id: 'p1',
                        name: 'Checked In',
                        booking_id: 'b1',
                        check_in_id: 'ci-1',
                    } as never,
                ],
                releasedBookingGroups: [],
                bookingTickets: [],
                pendingBookingGroups: [
                    {
                        bookingId: 'b2',
                        tickets: [{ id: 't2', name: 'Bob', booking_id: 'b2', ticket_type_id: null }],
                        displayName: 'Bob',
                        ticketCount: 1,
                    },
                ],
            },
            4,
            false,
        );

        expect(slots.map((slot) => slot.kind)).toEqual(['passenger', 'absent']);
        expect(slots[1]).toMatchObject({ bookingId: 'b2', ticketCount: 1, canCheckIn: true });
        expect(slots[0]).toMatchObject({
            kind: 'passenger',
            bookingId: 'b1',
        });
    });

    it('isControlPanelManifestModifiable is false once underway or terminal', () => {
        expect(isControlPanelManifestModifiable(null)).toBe(true);
        expect(isControlPanelManifestModifiable({ status: 'ready' } as never)).toBe(
            true,
        );
        expect(isControlPanelManifestModifiable({ status: 'underway' } as never)).toBe(
            false,
        );
        expect(isControlPanelManifestModifiable({ status: 'completed' } as never)).toBe(
            false,
        );
        expect(isControlPanelManifestModifiable({ status: 'cancelled' } as never)).toBe(
            false,
        );
    });
});
