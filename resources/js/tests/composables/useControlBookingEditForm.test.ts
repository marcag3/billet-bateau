import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { defineComponent, ref, shallowRef } from 'vue';
import { useControlBookingEditForm } from '../../composables/useControlBookingEditForm';

const mocks = vi.hoisted(() => ({
    context: {} as Record<string, unknown>,
    tripRows: [] as Record<string, unknown>[],
    updateBooking: vi.fn(),
    notify: vi.fn(),
}));

vi.mock('vue-i18n', () => ({
    useI18n: () => ({ locale: { value: 'en-US' }, t: (key: string) => key }),
}));
vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<typeof import('quasar')>()),
    useQuasar: () => ({ notify: mocks.notify }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../composables/useProgramTripSelectOptions', () => ({
    useProgramTripSelectOptions: () => ({
        tripRows: { value: mocks.tripRows },
        programTimezone: { value: 'America/Toronto' },
    }),
}));
vi.mock('../../composables/useBookingAdminCrud', () => ({
    isBookingCancelled: (deletedAt: string | null) => deletedAt != null,
    useBookingAdminCrud: () => ({
        updateBooking: mocks.updateBooking,
        clearSeatReleases: vi.fn(),
    }),
}));
vi.mock('../../composables/useControlPanelUndoCheckIn', () => ({
    useControlPanelUndoCheckIn: () => ({ undoCheckInForBooking: vi.fn() }),
}));
vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: vi.fn() }),
}));

function collectionOf(rows: Record<string, unknown>[]) {
    return shallowRef(
        createCollection(
            localOnlyCollectionOptions({
                getKey: (row: Record<string, unknown>) => String(row.id),
                initialData: rows,
            }),
        ),
    );
}

function booking(id: string, tripId: string) {
    return {
        id,
        program_id: 'program-1',
        trip_id: tripId,
        contact_name: 'Alice',
        contact_email: 'alice@example.com',
        contact_phone: '+15145550100',
        deleted_at: null,
        cancelled_by_voyage_id: null,
    };
}

function ticket(id: string, bookingId: string) {
    return { id, booking_id: bookingId, name: 'Guest', custom_fields: null, released_at: null };
}

async function mountForm() {
    let form!: ReturnType<typeof useControlBookingEditForm>;
    mount(
        defineComponent({
            setup() {
                form = useControlBookingEditForm('booking-1', vi.fn());
                return () => null;
            },
        }),
    );
    await flushPromises();
    return form;
}

describe('useControlBookingEditForm', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Both trips are full: two seats, two tickets each.
        mocks.tripRows = ['trip-1', 'trip-2'].map((id) => ({
            id,
            capacity: 2,
            scheduled_departure_at: null,
        }));
        mocks.context = {
            activeProgramIdRef: ref('program-1'),
            collections: {
                programs: collectionOf([{ id: 'program-1', booking_questions: null }]),
                bookings: collectionOf([booking('booking-1', 'trip-1'), booking('booking-2', 'trip-2')]),
                booking_tickets: collectionOf([
                    ticket('ticket-1', 'booking-1'),
                    ticket('ticket-2', 'booking-1'),
                    ticket('ticket-3', 'booking-2'),
                    ticket('ticket-4', 'booking-2'),
                ]),
                passengers: collectionOf([]),
                check_ins: collectionOf([]),
                ticket_types: collectionOf([]),
            },
        };
    });

    it('saves a contact change on a full trip', async () => {
        const form = await mountForm();

        form.contactName.value = 'Alicia';
        await form.onSaveSubmit();

        expect(mocks.updateBooking).toHaveBeenCalledWith(
            'booking-1',
            expect.objectContaining({ tripId: 'trip-1', contactName: 'Alicia' }),
        );
    });

    it('refuses to move the booking to a full trip', async () => {
        const form = await mountForm();

        form.tripId.value = 'trip-2';
        await form.onSaveSubmit();

        expect(mocks.updateBooking).not.toHaveBeenCalled();
        expect(mocks.notify).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'programsControl.capacityFull' }),
        );
    });
});
