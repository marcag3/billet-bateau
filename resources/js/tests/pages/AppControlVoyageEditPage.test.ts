import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { QSelect } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppControlVoyageEditPage from '../../pages/AppControlVoyageEditPage.vue';
import fr from '../../utilities/locales/fr';
import { button } from '../mocks/dialogs';
import { saveAction } from '../mocks/in-memory-transactor';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1', voyageId: 'voyage-1' }, query: {} }),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

type Row = { id: string; [column: string]: unknown };

const program_id = 'program-1';
const YESTERDAY = '2026-06-14T18:00:00Z';
const TODAY = '2026-06-15T18:00:00Z';

function rowsOf({ status, departureAt = TODAY }: { status: string; departureAt?: string }): Record<string, Row[]> {
    return {
        programs: [{ id: program_id, timezone: 'America/Toronto' }],
        products: [{ id: 'product-1', program_id, name: 'Rabaska' }],
        trips: [{ id: 'trip-1', program_id, product_id: 'product-1', scheduled_departure_at: departureAt }],
        voyages: [{ id: 'voyage-1', program_id, trip_id: 'trip-1', water_route_id: 'route-1', status }],
        voyage_boat: [{ id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'boat-1' }],
        voyage_guide: [{ id: 'vg-1', voyage_id: 'voyage-1', guide_id: 'guide-1' }],
        boats: [{ id: 'boat-1', program_id, name: 'Alouette' }],
        guides: [{ id: 'guide-1', program_id, name: 'Marie' }],
        water_routes: [{ id: 'route-1', program_id, name: 'Boucle' }],
    };
}

/** The page of `voyage-1`, whose rows in `loadingTable` arrive with `finish()`. */
async function openPage(voyage: Parameters<typeof rowsOf>[0], loadingTable: string) {
    const rows = rowsOf(voyage);
    const { collection: loading, finish: load } = loadingCollection<Row>(rows[loadingTable] ?? []);
    const finish = async (): Promise<void> => {
        if (loading.status !== 'ready') {
            load();
        }
        await flushPromises();
    };
    // The rows that still load arrive at the latest while the device saves the voyage.
    saveAction.mockReset().mockImplementation(finish);
    const collections: Record<string, unknown> = {
        voyages: shallowRef(localCollection<Row>(rows.voyages)),
        [loadingTable]: shallowRef(loading),
    };
    mocks.context = {
        activeProgramIdRef: ref(program_id),
        collections: new Proxy(collections, {
            get: (_, name: string) => (collections[name] ??= shallowRef(localCollection<Row>(rows[name]))),
        }),
    };
    const page = mountPage(AppControlVoyageEditPage);
    await flushPromises();

    return {
        page,
        loading,
        finish,
        /** The data reloads: the rows of this table leave, and come back with the function that this returns. */
        reload: async (table: string) => {
            const { collection: again, finish: comeBack } = loadingCollection<Row>(rows[table]!);
            (collections[table] as { value: unknown }).value = again;
            await flushPromises();
            return async () => {
                comeBack();
                await flushPromises();
            };
        },
        /** The text that each select shows, by its label. */
        selects: () =>
            Object.fromEntries(
                page.findAllComponents(QSelect).map((select) => [
                    select.props('label'),
                    select.get('.q-field__native').text(),
                ]),
            ),
    };
}

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T18:15:00Z'), toFake: ['Date'] });
});
afterEach(() => {
    vi.useRealTimers();
});

describe('a voyage whose data still loads', () => {
    it.each(['voyage_boat', 'voyage_guide', 'boats', 'guides', 'water_routes', 'trips', 'programs'])(
        'shows its fields once the %s are loaded, not empty or with an id before',
        async (table) => {
            const { page, selects, finish } = await openPage({ status: 'ready' }, table);
            expect(selects()).toEqual({});
            expect(page.text()).not.toContain(fr.programsControlAdmin.voyageNotFound);

            await finish();
            expect(selects()).toEqual({
                [fr.programsControlAdmin.trip]: expect.stringContaining('Rabaska'),
                [fr.programsControlAdmin.waterRoute]: 'Boucle',
                [fr.programsControl.selectBoats]: expect.stringContaining('Alouette'),
                [fr.programsControl.selectGuides]: expect.stringContaining('Marie'),
            });
        },
    );

    it.each(['voyage_boat', 'voyage_guide'])('keeps its %s when staff save as early as they can', async (table) => {
        const { page, loading, finish } = await openPage({ status: 'ready' }, table);
        const notify = vi.spyOn(page.vm.$q, 'notify');
        const remove = vi.spyOn(loading, 'delete').mockReturnValue({ isPersisted: { promise: Promise.resolve() } } as never);
        if (button(fr.programsControlAdmin.saveVoyage) === undefined) {
            await finish();
        }

        await page.get('input[type="datetime-local"]').setValue('2026-06-15T15:00');
        button(fr.programsControlAdmin.saveVoyage).click();
        await vi.waitFor(() =>
            expect(notify).toHaveBeenCalledWith(expect.objectContaining({ message: fr.programsControlAdmin.voyageSaved })),
        );

        expect(remove).not.toHaveBeenCalled();
    });

    it('keeps the change of boats that is not saved when the data reloads', async () => {
        const { page, finish, selects, reload } = await openPage({ status: 'ready' }, 'voyage_boat');
        await finish();
        const boats = page.findAllComponents(QSelect).find((select) => select.props('label') === fr.programsControl.selectBoats)!;
        boats.vm.$emit('update:modelValue', []);
        await flushPromises();

        const comeBack = await reload('voyage_boat');
        await comeBack();

        expect(selects()[fr.programsControl.selectBoats]).toBe('');
    });

    it.each([
        { departureAt: TODAY, isOffered: true },
        { departureAt: YESTERDAY, isOffered: false },
    ])('offers to restore the trip of $departureAt once its day is known: $isOffered', async ({ departureAt, isOffered }) => {
        const { page, finish } = await openPage({ status: 'cancelled', departureAt }, 'trips');
        expect(button(fr.programsControl.uncancelTrip)).toBeUndefined();

        await finish();
        expect(button(fr.programsControl.uncancelTrip) !== undefined).toBe(isOffered);
        expect(page.text().includes(fr.programsControl.uncancelTripDayOver)).toBe(!isOffered);
    });
});
