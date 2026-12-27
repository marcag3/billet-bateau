import { describe, expect, it } from 'vitest';
import { countTripSeats, hasSeatsForTickets, hasSeatsToBoard, seatCapacity } from '../../utilities/trip-seats';

const NOW = '2026-07-10T17:58:00Z';
const RELEASED = { released_at: '2026-07-10T17:55:00Z' };
const CANCELLED = { booking_deleted_at: '2026-07-10T12:00:00Z' };

type Ticket = { id: string; booking_id: string; released_at?: string; booking_deleted_at?: string; booking_confirmation_expires_at?: string };

const ticket = (id: string, state: Partial<Ticket> = {}): Ticket => ({ id, booking_id: `b-${id}`, ...state });
const aboard = (id: string) => ({ id: `p-${id}`, booking_id: `b-${id}`, booking_ticket_id: id });

function tripOf(input: {
    status?: string | null;
    capacity?: unknown;
    tickets?: Ticket[];
    passengers?: ReturnType<typeof aboard>[];
    now?: string;
}) {
    const { status = null, capacity = 4, tickets = [], passengers = [], now = NOW } = input;
    const voyage = status === null ? null : { status };
    const counted = countTripSeats({ capacity, voyage, tickets, passengers, nowMs: Date.parse(now) });
    return { voyage, ...counted };
}

describe('seats of a trip', () => {
    const guests = {
        tickets: [ticket('ada'), ticket('bob'), ticket('eve', RELEASED), ticket('kim', CANCELLED)],
        passengers: [aboard('ada')],
    };

    it.each([
        { status: 'ready', shown: 2, held: 2, free: 2, awaited: 1, pending: ['bob'] },
        // Bob is absent: his seat is empty, but nobody else can book it.
        { status: 'underway', shown: 1, held: 2, free: 3, awaited: 0, pending: ['bob'] },
        { status: 'completed', shown: 1, held: 2, free: 3, awaited: 0, pending: ['bob'] },
        // The trip took its bookings with it: they stay on the card, and only the toolbar leaves them out.
        { status: 'cancelled', shown: 3, held: 3, free: 1, awaited: 2, pending: ['bob', 'kim'] },
    ])('counts them on a departure with the status $status', ({ status, pending, ...expected }) => {
        const { seats, pendingTickets, releasedTickets } = tripOf({ status, ...guests });

        expect(seats).toEqual({ capacity: 4, aboard: 1, ...expected });
        expect(pendingTickets.map(({ id }) => id)).toEqual(pending);
        expect(releasedTickets.map(({ id }) => id)).toEqual(['eve']);
    });

    it('frees the seats of a booking that nobody confirmed when its time comes', () => {
        const tickets = [ticket('ada', { booking_confirmation_expires_at: '2026-07-10T18:00:00Z' })];

        expect(tripOf({ tickets, now: '2026-07-10T17:59:59Z' }).seats.held).toBe(1);
        expect(tripOf({ tickets, now: '2026-07-10T18:00:00Z' }).seats.held).toBe(0);
    });

    it.each([
        [10, 10],
        ['10', 10],
        [6.9, 6],
        [0, 0],
        [-1, 0],
        [null, null],
        [undefined, null],
        ['ten', null],
    ])('reads a capacity of %j as %j seats', (capacity, seats) => {
        expect(seatCapacity(capacity)).toBe(seats);
    });

    it('has no seat left, rather than fewer than none, on an overbooked trip', () => {
        expect(tripOf({ capacity: 1, tickets: [ticket('ada'), ticket('bob')] }).seats).toMatchObject({ held: 2, free: 0 });
    });
});

describe('whether people fit', () => {
    const two = [ticket('ada'), ticket('bob')];

    it.each([
        { capacity: 4, count: 2, fits: true },
        { capacity: 4, count: 3, fits: false },
        { capacity: 2, count: 1, fits: false },
        { capacity: 1, count: 1, fits: false },
        { capacity: 0, count: 1, fits: false },
        { capacity: null, count: 9, fits: true },
    ])('$count more tickets on a trip of $capacity seats with 2 taken: $fits', ({ capacity, count, fits }) => {
        expect(hasSeatsForTickets(tripOf({ capacity, tickets: two }).seats, count)).toBe(fits);
    });

    it('sells nothing on the seat of an absent guest', () => {
        const { seats } = tripOf({ status: 'underway', capacity: 2, tickets: two, passengers: [aboard('ada')] });

        expect(hasSeatsForTickets(seats, 1)).toBe(false);
    });

    describe('on board', () => {
        const tickets = [ticket('ada'), ticket('bob'), ticket('eve', RELEASED), ticket('kim', RELEASED)];
        const passengers = [aboard('ada')];
        const canBoard = (status: string, capacity: number | null, ids: string[]) =>
            hasSeatsToBoard(tripOf({ status, capacity, tickets, passengers }), ids.map((id) => ({ id })));

        it('needs a free seat for a seat that was given away, unlike an expected guest', () => {
            expect(canBoard('ready', 2, ['bob'])).toBe(true);
            expect(canBoard('ready', 2, ['eve'])).toBe(false);
            expect(canBoard('ready', 3, ['bob', 'eve'])).toBe(true);
            expect(canBoard('ready', 3, ['eve', 'kim'])).toBe(false);
            expect(canBoard('ready', 0, ['bob'])).toBe(false);
            expect(canBoard('ready', null, ['eve', 'kim'])).toBe(true);
        });

        describe('of an overbooked trip', () => {
            const guests = Array.from({ length: 13 }, (_, index) => ticket(`guest-${index + 1}`));
            const canJoin = (aboardCount: number, joining: Ticket[]) =>
                hasSeatsToBoard(
                    tripOf({
                        status: 'ready',
                        capacity: 12,
                        tickets: [...guests, ticket('eve', RELEASED)],
                        passengers: guests.slice(0, aboardCount).map(({ id }) => aboard(id)),
                    }),
                    joining,
                );

            it('takes the expected guests until the boat is full of people on board', () => {
                expect(guests.map((guest, index) => canJoin(index, [guest]))).toEqual([...Array(12).fill(true), false]);
            });

            it('takes a group only when all of it fits', () => {
                expect(canJoin(10, guests.slice(10, 12))).toBe(true);
                expect(canJoin(11, guests.slice(11, 13))).toBe(false);
            });

            it('takes nobody whose seat was given away, alone or with an expected guest', () => {
                expect(canJoin(0, [ticket('eve')])).toBe(false);
                expect(canJoin(0, [guests[0], ticket('eve')])).toBe(false);
            });
        });

        it('compares latecomers with the people on board after the departure', () => {
            expect(canBoard('underway', 2, ['eve'])).toBe(true);
            expect(canBoard('underway', 1, ['eve'])).toBe(false);
            expect(canBoard('underway', 2, ['bob', 'eve'])).toBe(false);
        });
    });
});
