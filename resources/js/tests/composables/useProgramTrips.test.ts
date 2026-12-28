import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, ref, shallowRef } from 'vue';
import { useProgramTrips } from '../../composables/useProgramTrips';
import { rowsSoFar } from '../../powersync/live-query-casts';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

type Row = { id: string } & Record<string, unknown>;

const trip = (id: string, at: string | null, rest: object = {}): Row => ({
    id,
    program_id: 'program-1',
    product_id: 'product-1',
    scheduled_departure_at: at,
    ...rest,
});
const voyage = (id: string, status: string): Row => ({ id, program_id: 'program-1', trip_id: 'trip-1', status });

let programId = ref('program-1');

function mountTrips(rows: { trips: Row[]; voyages?: Row[] }, collections: Record<string, unknown> = {}) {
    const voyages = localCollection(rows.voyages ?? []);
    mocks.context = {
        collections: {
            trips: shallowRef(localCollection(rows.trips)),
            products: shallowRef(
                localCollection([
                    { id: 'product-1', name: 'Rabaska', boat_type_id: 'type-1', water_route_id: null },
                    { id: 'product-2', name: 'Paris', boat_type_id: null, water_route_id: null },
                ]),
            ),
            boat_types: shallowRef(localCollection([{ id: 'type-1', name: 'Canot' }])),
            water_routes: shallowRef(localCollection()),
            voyages: shallowRef(voyages),
            ...collections,
        },
    };
    let result!: ReturnType<typeof useProgramTrips>;
    /** What the page draws, each time it draws. */
    const drawn: string[][] = [];
    mount(
        defineComponent({
            setup() {
                result = useProgramTrips(programId);
                return () => {
                    drawn.push(rowsSoFar(result.trips.value).map(({ id }) => id));
                    return null;
                };
            },
        }),
    );

    return { ...result, voyages, drawn };
}

beforeEach(() => {
    programId = ref('program-1');
});

describe('useProgramTrips', () => {
    it('lists the trips by departure then by id, and leaves out a trip without its product', async () => {
        const { trips } = mountTrips({
            trips: [
                trip('late', '2026-06-16T15:00:00Z'),
                trip('same-b', '2026-06-15T15:00:00Z'),
                trip('same-a', '2026-06-15T15:00:00Z'),
                trip('undated', null),
                trip('orphan', '2026-06-15T15:00:00Z', { product_id: 'deleted' }),
            ],
        });
        await flushPromises();

        expect(trips.value?.map(({ id }) => id)).toEqual(['undated', 'same-a', 'same-b', 'late']);
        expect(trips.value![0]).toMatchObject({ product_name: 'Rabaska', boatTypeName: 'Canot', voyage: null });
    });

    it('gives each trip its current departure, live', async () => {
        const { trips, voyages } = mountTrips({
            trips: [trip('trip-1', '2026-06-15T15:00:00Z'), trip('trip-2', '2026-06-16T15:00:00Z')],
            voyages: [voyage('voyage-1', 'draft'), voyage('voyage-2', 'cancelled')],
        });
        await flushPromises();
        expect(trips.value?.map((row) => row.voyage?.id)).toEqual(['voyage-2', undefined]);

        voyages.update('voyage-2', (draft) => {
            Object.assign(draft, { trip_id: 'trip-2' });
        });
        await flushPromises();
        expect(trips.value?.map((row) => row.voyage?.id)).toEqual(['voyage-1', 'voyage-2']);
    });

    it('keeps the same list when only a departure changes: what shows the trips is not computed again', async () => {
        const { trips, voyages } = mountTrips({
            trips: [trip('trip-1', '2026-06-15T15:00:00Z')],
            voyages: [voyage('voyage-1', 'draft')],
        });
        await flushPromises();
        const before = trips.value;

        voyages.update('voyage-1', (draft) => {
            Object.assign(draft, { status: 'ready' });
        });
        await flushPromises();
        expect(trips.value).toBe(before);
        expect(trips.value![0]!.voyage?.status).toBe('ready');
    });

    it.each(['trips', 'voyages'] as const)('has no list yet while the %s load', async (name) => {
        const rows = { trips: [trip('trip-1', '2026-06-15T15:00:00Z')], voyages: [voyage('voyage-1', 'ready')] };
        const { collection, finish } = loadingCollection(rows[name]);
        const { trips } = mountTrips(rows, { [name]: shallowRef(collection) });
        await flushPromises();
        expect(trips.value).toBeNull();

        finish();
        await flushPromises();
        expect(trips.value).toMatchObject([{ id: 'trip-1', voyage: { status: 'ready' } }]);
    });

    it('has no list yet before the local database is open, nor without a program', async () => {
        const collection = shallowRef<unknown>(null);
        const { trips } = mountTrips({ trips: [] }, { trips: collection });
        await flushPromises();
        expect(trips.value).toBeNull();

        collection.value = localCollection();
        await flushPromises();
        expect(trips.value).toEqual([]);

        programId.value = '';
        await flushPromises();
        expect(trips.value).toBeNull();
    });

    it('never draws a trip of the previous program after a change', async () => {
        const { drawn } = mountTrips({
            trips: [
                trip('trip-1', '2026-06-15T15:00:00Z'),
                trip('trip-2', '2026-06-15T15:00:00Z', { program_id: 'program-2', product_id: 'product-2' }),
            ],
        });
        await flushPromises();
        expect(drawn.at(-1)).toEqual(['trip-1']);

        drawn.length = 0;
        programId.value = 'program-2';
        await flushPromises();
        expect(drawn.at(-1)).toEqual(['trip-2']);
        expect(drawn.flat()).not.toContain('trip-1');
    });
});
