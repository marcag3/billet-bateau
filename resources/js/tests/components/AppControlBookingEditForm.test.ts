import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppControlBookingEditForm from '../../components/control-panel/AppControlBookingEditForm.vue';
import fr from '../../utilities/locales/fr';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' }, query: {} }),
    useRouter: () => ({ push: vi.fn() }),
}));

enableAutoUnmount(afterEach);

it('saves another change of a booking whose trip is not on this device', async () => {
    const program = { program_id: 'program-1' };
    const rows: Record<string, { id: string }[]> = {
        programs: [{ id: 'program-1', timezone: 'America/Toronto', booking_questions: null } as { id: string }],
        bookings: [{ ...program, id: 'booking-1', trip_id: 'elsewhere', contact_name: 'Sam', contact_email: null, contact_phone: null, deleted_at: null, cancelled_by_voyage_id: null } as { id: string }],
        booking_tickets: [{ ...program, id: 'ticket-1', booking_id: 'booking-1', ticket_type_id: 'adult', name: 'Sam', custom_fields: null, released_at: null } as { id: string }],
        ticket_types: [{ ...program, id: 'adult', title: 'Adulte' } as { id: string }],
    };
    const names = [...Object.keys(rows), 'trips', 'products', 'boat_types', 'water_routes', 'boats', 'guides', 'voyages', 'voyage_boat', 'voyage_guide', 'passengers'];
    const collections = Object.fromEntries(names.map((name) => [name, shallowRef(localCollection(rows[name] ?? []))]));
    mocks.context = { activeProgramIdRef: ref('program-1'), collections };
    const form = mountPage(AppControlBookingEditForm, { props: { bookingId: 'booking-1' } } as never);
    await flushPromises();
    expect(form.get<HTMLInputElement>(`input[aria-label="${fr.programsControlAdmin.trip}"]`).element.value).toBe(fr.programsControl.tripNotAvailable);

    await form.get(`input[aria-label="${fr.publicBooking.contactName}"]`).setValue('Samuel');
    await form.get('form').trigger('submit');
    await vi.waitFor(() => expect(collections.bookings.value.toArray).toMatchObject([{ contact_name: 'Samuel', trip_id: 'elsewhere' }]));
});
