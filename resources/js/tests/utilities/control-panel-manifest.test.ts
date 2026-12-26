import { describe, expect, it } from 'vitest';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import {
    boardingExceedsCapacity,
    buildManifestEntries,
    groupTicketsByBookingId,
    isControlPanelManifestModifiable,
    isSeatReleaseOpen,
    manifestEntryBoarding,
    manifestGroupMark,
    manifestPersonMark,
    manifestStateCounts,
    splitUnboardedTickets,
    type ControlPanelBookingTicketRow,
} from '../../utilities/control-panel-manifest';

describe('control-panel-manifest', () => {
    it('groupTicketsByBookingId keeps the tickets of a booking together', () => {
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
                ticketCount: 2,
            },
            {
                bookingId: 'b2',
                tickets: [{ id: 't3', name: 'Eve', booking_id: 'b2', ticket_type_id: null }],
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
            pendingBookingGroups: groupTicketsByBookingId(pending.map((id) => row(id, 'b2'))),
            releasedBookingGroups: groupTicketsByBookingId(released.map((id) => row(id, 'b2'))),
            ticketTypeIdsByTicketId: {},
        });

        const released = (entries: ReturnType<typeof buildManifestEntries>) =>
            entries.flatMap((entry) => entry.people).filter((person) => person.state === 'released');

        it('free a seat and allow readmission while there is room', () => {
            const entries = buildManifestEntries(card('ready', ['t2'], ['t3']), 3);

            expect(entries.map((entry) => entry.people.map((person) => person.state))).toEqual([
                ['present'],
                ['pending', 'released'],
            ]);
            expect(released(entries)).toMatchObject([{ canCheckIn: true, ticket: row('t3', 'b2') }]);
        });

        it('cannot be readmitted once the boat is full', () => {
            const entries = buildManifestEntries(card('ready', ['t2'], ['t3']), 2);

            expect(released(entries)).toMatchObject([{ canCheckIn: false }]);
        });

        it('are boarded from the line of the booking only when nobody else is expected', () => {
            const boarding = (pending: string[]) => {
                const entry = buildManifestEntries(card('ready', pending, ['t3']), 3)[1];
                return entry && manifestEntryBoarding(entry);
            };

            expect(boarding(['t2'])).toEqual({ readmit: false, tickets: [row('t2', 'b2')] });
            expect(boarding([])).toEqual({ readmit: true, tickets: [row('t3', 'b2')] });
        });

        it('count as absent after departure, with the rest of the booking', () => {
            const entries = buildManifestEntries(card('underway', ['t2'], ['t3']), 3);

            expect(entries.map((entry) => entry.people.map((person) => person.state))).toEqual([
                ['present'],
                ['absent', 'absent'],
            ]);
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

    describe('buildManifestEntries', () => {
        type Passenger = { id: string; name: string; booking_id: string | null; booking_ticket_id?: string | null };

        const ticket = (id: string, name = 'asd2', bookingId = 'b1') => ({
            id,
            name,
            booking_id: bookingId,
            ticket_type_id: 'adult',
        });
        const passenger = (ticketId: string, name = 'asd2', bookingId: string | null = 'b1'): Passenger => ({
            id: `p-${ticketId}`,
            name,
            booking_id: bookingId,
            booking_ticket_id: ticketId,
        });
        const manifest = (
            status: string | null,
            passengers: Passenger[],
            pending: ControlPanelBookingTicketRow[],
            ticketTypeIdsByTicketId: Record<string, string> = {},
        ) =>
            buildManifestEntries(
                {
                    voyage: status == null ? null : { id: 'v1', status },
                    passengers,
                    pendingBookingGroups: groupTicketsByBookingId(pending),
                    releasedBookingGroups: [],
                    ticketTypeIdsByTicketId,
                } as unknown as ControlPanelTripCardModel,
                12,
            );
        const ids = Array.from({ length: 10 }, (_, index) => `t${index}`);
        const countLabel = (key: string, named: Record<string, number>) =>
            `${named.count} ${key.replace('programsControl.', '')}`;

        it('puts a boarded group of ten on one line, with each person and their ticket type', () => {
            const [group, ...others] = manifest(
                'ready',
                ids.map((id) => passenger(id)),
                [],
                Object.fromEntries(ids.map((id) => [id, 'adult'])),
            );

            expect(others).toEqual([]);
            expect(group).toMatchObject({ bookingId: 'b1', name: 'asd2', canRemoveBooking: false });
            expect(manifestStateCounts(group.people, countLabel)).toEqual(['10 presentCount']);
            expect(group.people).toHaveLength(10);
            expect(group.people[2]).toMatchObject({
                name: 'asd2 (3/10)',
                passengerId: 'p-t2',
                ticketTypeId: 'adult',
                canRemove: true,
            });
        });

        it('keeps the key, the name and the order of a group while its people board', () => {
            const ada = ticket('t1', 'Ada');
            const bob = ticket('t2', 'Bob');
            const summary = (entries: ReturnType<typeof manifest>) =>
                entries.map(({ key, name, people }) => [key, name, people.map((person) => person.name)]);
            const expected = [['booking-b1', 'Ada', ['Ada', 'Bob']]];

            expect(summary(manifest(null, [], [ada, bob]))).toEqual(expected);
            expect(summary(manifest('ready', [passenger('t2', 'Bob')], [ada]))).toEqual(expected);
            expect(summary(manifest('ready', [passenger('t1', 'Ada')], [bob]))).toEqual(expected);
            expect(
                summary(manifest('ready', [passenger('t2', 'Bob'), passenger('t1', 'Ada')], [])),
            ).toEqual(expected);
        });

        it('numbers the guests of different bookings who share a name, and keeps the numbers while they board', () => {
            const names = (entries: ReturnType<typeof manifest>) =>
                Object.fromEntries(entries.map(({ key, name, people }) => [key, [name, people[0].name]]));
            const expected = {
                'booking-b1': ['Jean (1/2)', 'Jean (1/2)'],
                'booking-b2': ['Jean (2/2)', 'Jean (2/2)'],
            };
            const [first, second] = [ticket('t1', 'Jean', 'b1'), ticket('t2', 'Jean', 'b2')];

            expect(names(manifest(null, [], [first, second]))).toEqual(expected);
            expect(names(manifest('ready', [passenger('t2', 'Jean', 'b2')], [first]))).toEqual(expected);
        });

        it('lets staff remove a booking only until someone boards with it', () => {
            expect(manifest(null, [], [ticket('t1')])[0].canRemoveBooking).toBe(true);
            expect(manifest('ready', [], [ticket('t1')])[0].canRemoveBooking).toBe(true);
            expect(
                manifest('ready', [passenger('t2')], [ticket('t1')])[0].canRemoveBooking,
            ).toBe(false);
            expect(manifest('underway', [], [ticket('t1')])[0].canRemoveBooking).toBe(false);
        });

        it('keeps every passenger without a ticket or without a booking', () => {
            const entries = manifest(
                'ready',
                [
                    { id: 'p1', name: 'Legacy', booking_id: 'b1' },
                    { id: 'p2', name: 'Walk-in', booking_id: null },
                    { id: 'p3', name: 'Walk-in', booking_id: null },
                ],
                [ticket('t1', 'Ada')],
            );

            expect(entries.map(({ key, bookingId }) => [key, bookingId])).toEqual([
                ['booking-b1', 'b1'],
                ['passenger-p2', null],
                ['passenger-p3', null],
            ]);
            expect(entries[0].people.map((person) => [person.name, person.state])).toEqual([
                ['Ada', 'pending'],
                ['Legacy', 'present'],
            ]);
        });

        it('tells who had boarded a cancelled departure from who was only expected', () => {
            const [group] = manifest('cancelled', [passenger('t1', 'Ada')], [ticket('t2', 'Bob')]);

            expect(group.people.map((person) => [person.name, manifestPersonMark(person)])).toEqual([
                ['Ada', 'wasOnBoard'],
                ['Bob', null],
            ]);
            expect(manifestStateCounts(group.people, countLabel)).toEqual(['1 wasOnBoardCount', '1 ticketCount']);

            const [restored] = manifest('ready', [passenger('t1', 'Ada')], [ticket('t2', 'Bob')]);
            expect(restored.people.map(({ state }) => state)).toEqual(['present', 'pending']);
        });

        it.each([
            { status: null, state: 'pending', canCheckIn: true, bookedOut: true, unbookedOut: true },
            { status: 'ready', state: 'pending', canCheckIn: true, bookedOut: true, unbookedOut: true },
            { status: 'underway', state: 'absent', canCheckIn: true, bookedOut: true, unbookedOut: false },
            { status: 'completed', state: 'absent', canCheckIn: false, bookedOut: false, unbookedOut: false },
            { status: 'cancelled', state: 'cancelled', canCheckIn: false, bookedOut: false, unbookedOut: false },
        ])('allows the right actions on a departure with the status $status', (expected) => {
            const [booked, unbooked, waiting] = manifest(
                expected.status,
                [passenger('t1'), { id: 'p2', name: 'Eve', booking_id: null }],
                [ticket('t3', 'Bob', 'b2')],
            );

            expect(booked.people[0].canRemove).toBe(expected.bookedOut);
            expect(unbooked.people[0].canRemove).toBe(expected.unbookedOut);
            expect(waiting.people[0]).toMatchObject({
                state: expected.state,
                canCheckIn: expected.canCheckIn,
            });
        });

        it('marks a group when one of its guests has not confirmed their email address', () => {
            const [group] = manifest(
                null,
                [],
                [
                    { ...ticket('t1'), attendance_confirmed: true },
                    { ...ticket('t2'), awaiting_confirmation: true },
                ],
            );

            expect(manifestGroupMark(group.people)).toBe('awaitingConfirmation');
            expect(manifestGroupMark(group.people.slice(0, 1))).toBe('attendanceConfirmed');
            expect(manifestGroupMark([])).toBeNull();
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
