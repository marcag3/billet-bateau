import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { QSelect } from 'quasar';
import { afterEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppControlVoyageCreatePage from '../../pages/AppControlVoyageCreatePage.vue';
import fr from '../../utilities/locales/fr';
import { button } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, push: vi.fn() }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' }, query: {} }),
    useRouter: () => ({ push: mocks.push }),
}));

enableAutoUnmount(afterEach);

async function openPage() {
    const program = { program_id: 'program-1' };
    const rows: Record<string, { id: string }[]> = {
        programs: [{ id: 'program-1', timezone: 'America/Toronto' } as { id: string }],
        products: [{ ...program, id: 'product-1', name: 'Rabaska', capacity: 6, water_route_id: 'route-1' } as { id: string }],
        trips: [
            { ...program, id: 'trip-1', product_id: 'product-1', scheduled_departure_at: '2026-06-15T15:00:00Z' } as { id: string },
        ],
        water_routes: [{ ...program, id: 'route-1', name: 'Boucle' } as { id: string }],
    };
    const names = ['boat_types', 'voyages', 'voyage_boat', 'voyage_guide', 'boats', 'guides', 'passengers', 'bookings'];
    const collections = Object.fromEntries(
        [...Object.keys(rows), ...names].map((name) => [name, shallowRef(localCollection(rows[name] ?? []))]),
    );
    mocks.context = { activeProgramIdRef: ref('program-1'), collections };
    const page = mountPage(AppControlVoyageCreatePage);
    await flushPromises();

    return { page, voyages: () => collections.voyages!.value.toArray };
}

const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const errorOf = (label: string) =>
    field(label).getAttribute('aria-invalid') === 'true'
        ? field(label).closest('.q-field')?.querySelector('[role="alert"]')?.textContent
        : undefined;

it('shows what is missing and goes to the trip, then creates the voyage once it is chosen', async () => {
    const { page, voyages } = await openPage();
    const { trip, waterRoute, createVoyage } = fr.programsControlAdmin;
    button(createVoyage).click();

    await vi.waitFor(() => expect(document.activeElement).toBe(field(trip)));
    expect([trip, waterRoute].map(errorOf)).toEqual(['Sélectionnez une sortie.', 'Sélectionnez un parcours.']);
    expect(voyages()).toEqual([]);

    const tripSelect = page.findAllComponents(QSelect).find((select) => select.props('label') === trip)!;
    tripSelect.vm.$emit('update:modelValue', 'trip-1');
    await vi.waitFor(() => expect([trip, waterRoute].map(errorOf)).toEqual([undefined, undefined]));
    button(createVoyage).click();
    await vi.waitFor(() => expect(voyages()).toMatchObject([{ trip_id: 'trip-1', water_route_id: 'route-1' }]));
});
