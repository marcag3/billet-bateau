import type { PowerSyncDatabase } from '@powersync/web';
import * as Sentry from '@sentry/vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wirePowerSyncCollections } from '../../powersync/collections.registry';
import {
    collectionRefs,
    hasUnreadableRows,
    powerSyncDbRef,
    programsDeserializationError,
} from '../../powersync/powersync-runtime-state';
import { SILENCE_LIMIT_S, watchDatabaseSilence } from '../../powersync/database-silence';
import { failedLists } from '../../powersync/failed-lists';

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }));
vi.mock('quasar', async (importOriginal) => ({ ...(await importOriginal<object>()), Notify: { create: () => () => undefined } }));

type Rows = object[] | Error;

/**
 * The open local database, whose tables are empty, except those given in `rows`. An error in place of rows fails the
 * read, and a promise holds it.
 */
function fakeDatabase(rows: Record<string, Rows | Promise<Rows>> = {}): PowerSyncDatabase {
    const readRows = async (table: string): Promise<object[]> => {
        const found = (await rows[table]) ?? [];
        if (found instanceof Error) {
            throw found;
        }

        return found;
    };
    const runLocked = (work: () => Promise<unknown>) => work();
    const db = {
        logger: { log: vi.fn() },
        database: { readLock: runLocked, writeLock: runLocked },
        onChangeWithCallback: () => () => undefined,
        triggers: {
            createDiffTrigger: async ({ source, hooks }) => {
                await db.database.writeLock(() => hooks.beforeCreate({ getAll: () => readRows(source) }));

                return async () => undefined;
            },
        },
    } as unknown as PowerSyncDatabase;
    powerSyncDbRef.value = db;

    return db;
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
    for (const collection of Object.values(collectionRefs)) {
        collection.value = null;
    }
    hasUnreadableRows.value = false;
    failedLists.value = new Set();
    powerSyncDbRef.value = null;
    vi.mocked(Sentry.captureException).mockClear();
    programsDeserializationError.value = null;
    vi.restoreAllMocks();
});

it('gives each collection its name, its table and its indexes', () => {
    wirePowerSyncCollections(fakeDatabase());

    const wired = Object.entries(collectionRefs).map(([key, { value: collection }]) => [
        key,
        collection?.id,
        collection?.utils.getMeta().tableName,
        [...(collection?.indexes.values() ?? [])].map((index) => (index.expression as { path: string[] }).path.join('.')),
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
        ['passengers', 'passengers', 'passengers', ['id', 'voyage_id', 'booking_ticket_id', 'booking_id']],
        ['voyage_boat', 'voyage_boat', 'voyage_boat', ['id', 'voyage_id']],
        ['voyage_guide', 'voyage_guide', 'voyage_guide', ['id', 'voyage_id']],
    ]);
});

it('reads the rows of the local database through the schema', async () => {
    wirePowerSyncCollections(
        fakeDatabase({ trips: [{ id: 'trip-1', scheduled_departure_at: '2026-07-01T14:00:00Z' }] }),
    );

    await vi.waitFor(() => expect(collectionRefs.trips.value?.isReady()).toBe(true));

    expect(collectionRefs.trips.value?.get('trip-1')?.scheduled_departure_at).toEqual(new Date('2026-07-01T14:00:00Z'));
    expect(hasUnreadableRows.value).toBe(false);
});

it.each([
    { table: 'programs', isProgramsError: true },
    { table: 'boats', isProgramsError: false },
])('reports a row of $table that cannot be read', async ({ table, isProgramsError }) => {
    wirePowerSyncCollections(fakeDatabase({ [table]: [{ id: 'row-1', name: 12 }] }));

    await vi.waitFor(() => expect(hasUnreadableRows.value).toBe(true));

    expect(programsDeserializationError.value !== null).toBe(isProgramsError);
});

describe('a list that cannot be read', () => {
    const damaged = new Error('database disk image is malformed');

    it('is known, reported once, and does not hide the others', async () => {
        wirePowerSyncCollections(fakeDatabase({ trips: damaged }));

        await vi.waitFor(() => expect(collectionRefs.boats.value?.isReady()).toBe(true));
        await vi.waitFor(() => expect(collectionRefs.trips.value?.status).toBe('error'));

        expect([...failedLists.value]).toEqual(['trips']);
        expect(Sentry.captureException).toHaveBeenCalledOnce();
        expect(vi.mocked(Sentry.captureException).mock.calls[0][0]).toMatchObject({
            message: 'The local list trips could not load: database disk image is malformed',
        });
    });

    it('is forgotten once it loads, even after TanStack DB emptied it', async () => {
        const rows: Record<string, object[] | Error> = { trips: damaged };
        wirePowerSyncCollections(fakeDatabase(rows));
        await vi.waitFor(() => expect(failedLists.value.has('trips')).toBe(true));

        // What happens after 5 minutes without use, then at the next use.
        await collectionRefs.trips.value?.cleanup();
        collectionRefs.trips.value?.startSyncImmediate();
        await vi.waitFor(() => expect(Sentry.captureException).toHaveBeenCalledTimes(2));
        expect(failedLists.value.has('trips')).toBe(true);

        rows.trips = [];
        await collectionRefs.trips.value?.cleanup();
        collectionRefs.trips.value?.startSyncImmediate();
        await vi.waitFor(() => expect(failedLists.value.size).toBe(0));
        expect(Sentry.captureException).toHaveBeenCalledTimes(2);
    });

    it('is known too when the database never answers, and forgotten once it does', async () => {
        vi.useFakeTimers();
        const closing = new AbortController();
        let answer: (rows: object[]) => void = () => undefined;
        const db = fakeDatabase({ trips: new Promise((resolve) => (answer = resolve)) });
        watchDatabaseSilence(db, closing.signal);
        wirePowerSyncCollections(db);

        await vi.advanceTimersByTimeAsync(SILENCE_LIMIT_S * 1000);
        expect([...failedLists.value]).toEqual(['trips']);

        answer([]);
        await vi.advanceTimersByTimeAsync(0);
        expect(failedLists.value.size).toBe(0);
        closing.abort();
        vi.useRealTimers();
    });

    it('is not a failure when the database closes, as on a sign-out', async () => {
        wirePowerSyncCollections(fakeDatabase({ trips: damaged }));
        const trips = collectionRefs.trips.value;
        powerSyncDbRef.value = null;

        await vi.waitFor(() => expect(trips?.status).toBe('error'));

        expect(failedLists.value.size).toBe(0);
        expect(Sentry.captureException).not.toHaveBeenCalled();
    });
});
