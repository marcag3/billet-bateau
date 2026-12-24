import { describe, expect, it } from 'vitest';
import {
    buildManifestSlots,
    derivePendingBookingGroups,
    groupTicketsByBookingId,
    isControlPanelManifestModifiable,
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

    it('derivePendingBookingGroups keeps the tickets of a group that have not boarded', () => {
        const ada = { id: 't1', name: 'Ada', booking_id: 'b1', ticket_type_id: null };
        const adaGuest = { id: 't2', name: 'Ada', booking_id: 'b1', ticket_type_id: null };
        const bob = { id: 't3', name: 'Bob', booking_id: 'b2', ticket_type_id: null };

        expect(
            derivePendingBookingGroups(
                [ada, adaGuest, bob],
                [
                    { booking_id: 'b1', booking_ticket_id: 't2' },
                    { booking_id: 'b2', booking_ticket_id: 't3' },
                ],
            ),
        ).toEqual([
            { bookingId: 'b1', tickets: [ada], displayName: 'Ada', ticketCount: 1 },
        ]);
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
