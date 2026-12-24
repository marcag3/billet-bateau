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
