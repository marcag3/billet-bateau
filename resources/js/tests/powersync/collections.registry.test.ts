import type { PowerSyncDatabase } from '@powersync/web';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { wirePowerSyncCollections } from '../../powersync/collections.registry';
import {
    collectionRefs,
    errorMessage,
    programsDeserializationError,
} from '../../powersync/powersync-runtime-state';

/** A local database whose tables are empty, except those given in `rows`. */
function fakeDatabase(rows: Record<string, object[]> = {}): PowerSyncDatabase {
    return {
        logger: { log: vi.fn() },
        onChangeWithCallback: () => () => undefined,
        triggers: {
            createDiffTrigger: async ({ source, hooks }) => {
                await hooks.beforeCreate({ getAll: async () => rows[source] ?? [] });

                return async () => undefined;
            },
        },
    } as unknown as PowerSyncDatabase;
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
    for (const collection of Object.values(collectionRefs)) {
        collection.value = null;
    }
    errorMessage.value = '';
    programsDeserializationError.value = null;
    vi.restoreAllMocks();
});

it('gives each collection its name, its table and its indexes', () => {
    wirePowerSyncCollections(fakeDatabase());

    const wired = Object.entries(collectionRefs).map(([key, { value: collection }]) => [
        key,
        collection.id,
        collection.utils.getMeta().tableName,
        [...collection.indexes.values()].map((index) => (index.expression as { path: string[] }).path.join('.')),
    ]);

    expect(wired).toEqual([
        ['programs', 'programs', 'programs', ['id']],
        ['program_user', 'program_user', 'program_user', ['id', 'program_id']],
        ['boat_types', 'boat_types', 'boat_types', ['id']],
        ['boats', 'boats', 'boats', ['id', 'program_id', 'boat_type_id']],
        ['products', 'products', 'products', ['id', 'program_id', 'boat_type_id', 'water_route_id']],
        ['trips', 'trips', 'trips', ['id', 'program_id', 'product_id']],
        ['ticket_types', 'ticket_types', 'ticket_types', ['id']],
        ['bookings', 'bookings', 'bookings', ['id', 'program_id', 'trip_id']],
        ['booking_tickets', 'booking_tickets', 'booking_tickets', ['id', 'booking_id']],
        ['water_routes', 'water_routes', 'water_routes', ['id']],
        ['template_days', 'template_days', 'template_days', ['id']],
        ['template_day_slots', 'template_day_slots', 'template_day_slots', ['id']],
        ['template_day_dates', 'template_day_dates', 'template_day_dates', ['id']],
        ['guides', 'guides', 'guides', ['id']],
        ['voyages', 'voyages', 'voyages', ['id', 'program_id', 'trip_id']],
        ['passengers', 'passengers', 'passengers', ['id', 'voyage_id', 'booking_ticket_id']],
        ['check_ins', 'check_ins', 'check_ins', ['id', 'voyage_id', 'booking_id']],
        ['voyage_boat', 'voyage_boat', 'voyage_boat', ['id', 'voyage_id']],
        ['voyage_guide', 'voyage_guide', 'voyage_guide', ['id', 'voyage_id']],
    ]);
});

it('reads the rows of the local database through the schema', async () => {
    wirePowerSyncCollections(
        fakeDatabase({ trips: [{ id: 'trip-1', scheduled_departure_at: '2026-07-01T14:00:00Z' }] }),
    );

    await vi.waitFor(() => expect(collectionRefs.trips.value.isReady()).toBe(true));

    expect(collectionRefs.trips.value.get('trip-1').scheduled_departure_at).toEqual(new Date('2026-07-01T14:00:00Z'));
    expect(errorMessage.value).toBe('');
});

it.each([
    { table: 'programs', isProgramsError: true },
    { table: 'boats', isProgramsError: false },
])('reports a row of $table that cannot be read', async ({ table, isProgramsError }) => {
    wirePowerSyncCollections(fakeDatabase({ [table]: [{ id: 'row-1', name: 12 }] }));

    await vi.waitFor(() => expect(errorMessage.value).not.toBe(''));

    expect(programsDeserializationError.value !== null).toBe(isProgramsError);
});
