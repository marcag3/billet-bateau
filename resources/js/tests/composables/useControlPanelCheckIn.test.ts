import { describe, expect, it, vi } from 'vitest';
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { shallowRef } from 'vue';
import { useControlPanelCheckIn } from '../../composables/useControlPanelCheckIn';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../composables/useNotifyAsyncAction', () => ({
    useNotifyAsyncAction: () => ({ runWithNotify: (action: () => Promise<unknown>) => action() }),
}));

function collectionOf(rows: Record<string, unknown>[] = []) {
    return shallowRef(
        createCollection(
            localOnlyCollectionOptions({
                getKey: (row: Record<string, unknown>) => String(row.id),
                initialData: rows,
            }),
        ),
    );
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
        const card = {
            trip: { id: 'trip-1', program_id: 'program-1', water_route_id: 'route-1', capacity: 5 },
            voyage: null,
            passengers: [],
            pendingBookingGroups: [],
        } as unknown as ControlPanelTripCardModel;

        await useControlPanelCheckIn().checkInBooking({ card, bookingId: 'booking-1', tickets: [ticket] });

        expect(passengers.value.size).toBe(1);
        expect(bookings.value.get('booking-1')?.confirmation_expires_at).toBeNull();
    });

    describe('without a departure on the card', () => {
        const card = {
            trip: { id: 'trip-1', program_id: 'program-1', water_route_id: 'route-1', capacity: 5 },
            voyage: null,
            passengers: [],
            pendingBookingGroups: [],
        } as unknown as ControlPanelTripCardModel;

        async function boardOnDevice(guest: string, knownVoyages: Record<string, unknown>[] = []) {
            const collections = {
                bookings: collectionOf(),
                passengers: collectionOf(),
                voyages: collectionOf(knownVoyages),
                check_ins: collectionOf(),
            };
            mocks.context = { refreshOutboxSnapshot: vi.fn(), collections };
            await useControlPanelCheckIn().checkInBooking({
                card,
                bookingId: `booking-${guest}`,
                tickets: [
                    { id: `ticket-${guest}`, name: guest, booking_id: `booking-${guest}`, ticket_type_id: null },
                ],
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
                voyages: collectionOf(),
                check_ins: checkIns,
            },
        };
        const card = {
            trip: { id: 'trip-1', program_id: 'program-1', water_route_id: 'route-1', capacity: 5 },
            voyage: { id: 'voyage-1', status },
            passengers: [],
            pendingBookingGroups: [],
        } as unknown as ControlPanelTripCardModel;
        const ticket = { id: 'ticket-1', name: 'Alex', booking_id: 'booking-1', ticket_type_id: null };

        await expect(
            useControlPanelCheckIn().checkInBooking({ card, bookingId: 'booking-1', tickets: [ticket] }),
        ).rejects.toThrow('programsControl.departureFinished');

        expect(passengers.value.size).toBe(0);
        expect(checkIns.value.size).toBe(0);
    });
});
