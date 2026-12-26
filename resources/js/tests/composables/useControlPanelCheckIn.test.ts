import { describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { useControlPanelCheckIn } from '../../composables/useControlPanelCheckIn';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../composables/useNotifyAsyncAction', () => ({
    useNotifyAsyncAction: () => ({ runWithNotify: (action: () => Promise<unknown>) => action() }),
}));

function collectionOf(rows: Record<string, unknown>[] = []) {
    return shallowRef(localCollection(rows));
}

/** Card of a trip of 5 seats, where these tickets are still expected. */
function cardWith(
    tickets: Record<string, unknown>[],
    { voyage = null, ...rest }: { voyage?: Record<string, unknown> | null; passengers?: Record<string, unknown>[]; capacity?: number } = {},
) {
    return {
        trip: { id: 'trip-1', program_id: 'program-1', water_route_id: 'route-1', capacity: rest.capacity ?? 5 },
        voyage,
        passengers: rest.passengers ?? [],
        pendingBookingGroups: tickets.map((row) => ({ bookingId: row.booking_id, tickets: [row], ticketCount: 1 })),
        releasedBookingGroups: [],
    } as unknown as ControlPanelTripCardModel;
}

describe('useControlPanelCheckIn', () => {
    it('confirms a booking on hold when part of its group boards', async () => {
        const bookings = collectionOf([
            { id: 'booking-1', confirmation_expires_at: '2026-07-10T18:00:00Z' },
        ]);
        const passengers = collectionOf();
        mocks.context = {
            refreshOutboxSnapshot: vi.fn(),
            collections: { bookings, passengers, voyages: collectionOf(), check_ins: collectionOf() },
        };
        const ticket = {
            id: 'ticket-1',
            name: 'Alex',
            booking_id: 'booking-1',
            ticket_type_id: null,
            awaiting_confirmation: true,
        };

        await useControlPanelCheckIn().checkInBooking({ card: cardWith([ticket]), bookingId: 'booking-1', tickets: [ticket] });

        expect(passengers.value.size).toBe(1);
        expect(bookings.value.get('booking-1')?.confirmation_expires_at).toBeNull();
    });

    describe('without a departure on the card', () => {
        async function boardOnDevice(guest: string, knownVoyages: Record<string, unknown>[] = []) {
            const collections = {
                bookings: collectionOf(),
                passengers: collectionOf(),
                voyages: collectionOf(knownVoyages),
                check_ins: collectionOf(),
            };
            mocks.context = { refreshOutboxSnapshot: vi.fn(), collections };
            const ticket = { id: `ticket-${guest}`, name: guest, booking_id: `booking-${guest}`, ticket_type_id: null };
            await useControlPanelCheckIn().checkInBooking({
                card: cardWith([ticket]),
                bookingId: `booking-${guest}`,
                tickets: [ticket],
            });
            return {
                voyageIds: collections.voyages.value.toArray.map((voyage) => voyage.id),
                boardedOn: collections.passengers.value.toArray.map((passenger) => passenger.voyage_id),
            };
        }

        it('gives the departure the same id on two offline devices', async () => {
            const devices = [await boardOnDevice('Alex'), await boardOnDevice('Sam')];

            expect(devices).toEqual([
                { voyageIds: ['trip-1'], boardedOn: ['trip-1'] },
                { voyageIds: ['trip-1'], boardedOn: ['trip-1'] },
            ]);
        });

        it('boards on the departure another device created meanwhile', async () => {
            const device = await boardOnDevice('Alex', [
                { id: 'voyage-1', trip_id: 'trip-1', status: 'ready' },
            ]);

            expect(device).toEqual({ voyageIds: ['voyage-1'], boardedOn: ['voyage-1'] });
        });

        it('creates a departure of its own when the id is taken by one moved to another trip', async () => {
            const device = await boardOnDevice('Alex', [
                { id: 'trip-1', trip_id: 'trip-2', status: 'ready' },
            ]);

            expect(device.voyageIds).toHaveLength(2);
            expect(device.boardedOn).not.toContain('trip-1');
        });
    });

    it.each(['completed', 'cancelled'])('boards nobody once the departure is %s', async (status) => {
        const passengers = collectionOf();
        const checkIns = collectionOf();
        mocks.context = {
            collections: {
                bookings: collectionOf(),
                passengers,
                voyages: collectionOf([{ id: 'voyage-1', trip_id: 'trip-1', status }]),
                check_ins: checkIns,
            },
        };
        const ticket = { id: 'ticket-1', name: 'Alex', booking_id: 'booking-1', ticket_type_id: null };
        const card = cardWith([ticket], { voyage: { id: 'voyage-1', status } });

        await expect(
            useControlPanelCheckIn().checkInBooking({ card, bookingId: 'booking-1', tickets: [ticket] }),
        ).rejects.toThrow('programsControl.departureFinished');

        expect(passengers.value.size).toBe(0);
        expect(checkIns.value.size).toBe(0);
    });

    describe('when another device changed the list meanwhile', () => {
        const ticketOf = (id: string) => ({ id, name: id, booking_id: 'booking-1', ticket_type_id: null });
        const passengerOf = (ticketId: string) => ({
            id: `other-${ticketId}`,
            voyage_id: 'trip-1',
            name: ticketId,
            booking_id: 'booking-1',
            booking_ticket_id: ticketId,
        });
        const [alex, sam] = [ticketOf('alex'), ticketOf('sam')];

        function checkIn(card: ControlPanelTripCardModel | null, onBoard: Record<string, unknown>[] = []) {
            const passengers = collectionOf(onBoard);
            const voyages = collectionOf();
            mocks.context = {
                refreshOutboxSnapshot: vi.fn(),
                collections: { bookings: collectionOf(), passengers, voyages, check_ins: collectionOf() },
            };
            return {
                done: useControlPanelCheckIn().checkInBooking({ card, bookingId: 'booking-1', tickets: [alex, sam] }),
                ticketsOnBoard: () => passengers.value.toArray.map((row) => row.booking_ticket_id).sort(),
                voyages,
            };
        }

        it('boards only the others when one is already on board, even on the last seats', async () => {
            const onBoard = [passengerOf('alex')];
            const { done, ticketsOnBoard } = checkIn(cardWith([sam], { passengers: onBoard, capacity: 2 }), onBoard);
            await done;

            expect(ticketsOnBoard()).toEqual(['alex', 'sam']);
        });

        it('boards everyone once when the button is pressed twice', async () => {
            const { done, ticketsOnBoard } = checkIn(cardWith([alex, sam]));
            await Promise.all([
                done,
                useControlPanelCheckIn().checkInBooking({
                    card: cardWith([alex, sam]),
                    bookingId: 'booking-1',
                    tickets: [alex, sam],
                }),
            ]);

            expect(ticketsOnBoard()).toEqual(['alex', 'sam']);
        });

        it('says so when all of them are already on board', async () => {
            const onBoard = [passengerOf('alex'), passengerOf('sam')];
            const { done, ticketsOnBoard, voyages } = checkIn(cardWith([], { passengers: onBoard }), onBoard);

            await expect(done).rejects.toThrow('programsControl.checkInAlreadyOnBoard');
            expect(ticketsOnBoard()).toEqual(['alex', 'sam']);
            expect(voyages.value.size).toBe(0);
        });

        it('leaves out a ticket that is no longer on the list of the trip', async () => {
            const { done, ticketsOnBoard } = checkIn(cardWith([sam]));
            await done;

            expect(ticketsOnBoard()).toEqual(['sam']);
        });

        it.each([
            ['the booking', cardWith([])],
            ['the trip', null],
        ])('says so when %s is gone', async (_what, card) => {
            const { done, ticketsOnBoard } = checkIn(card);

            await expect(done).rejects.toThrow('programsControl.checkInNoLongerListed');
            expect(ticketsOnBoard()).toEqual([]);
        });
    });
});
