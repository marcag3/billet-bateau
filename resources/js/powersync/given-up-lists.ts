import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { getAppPowerSyncContext } from './app-powersync.runtime';
import { tanstackCollectionDefaults } from './collection-defaults';
import type { PowerSyncCollectionKey } from './collection-factories';
import { liveQueryRows } from './live-query-casts';

/**
 * The lists that only add a name or a detail to the rows of others. Never one that counts the seats or says who is on
 * board: without it, the panel would sell a seat twice.
 */
const DETAIL_LISTS = ['boat_types', 'water_routes', 'voyage_boat', 'voyage_guide'] as const satisfies PowerSyncCollectionKey[];
type DetailList = (typeof DETAIL_LISTS)[number];

const emptyLists = Object.fromEntries(
    DETAIL_LISTS.map((name) => [
        name,
        createCollection({
            id: `empty_${name}`,
            ...tanstackCollectionDefaults,
            ...localOnlyCollectionOptions({ getKey: ({ id }: { id: string }) => id }),
        }),
    ]),
);

/** Whether one of them could not load, or never answered. A slow one may still answer: record what a write needs to know. */
export function hasFailedList(...names: PowerSyncCollectionKey[]): boolean {
    const { failedLists } = getAppPowerSyncContext();

    return names.some((name) => failedLists.value.has(name));
}

/**
 * For a query that joins it: one list that fails leaves the whole query without an answer. An empty one takes its place
 * then, and the page says which detail is missing.
 */
export function detailCollection<K extends DetailList>(name: K) {
    const { collections } = getAppPowerSyncContext();
    const collection = collections[name].value;

    return hasFailedList(name) ? (emptyLists[name] as unknown as NonNullable<typeof collection>) : collection;
}

/**
 * The rows, null while they load, and none once a list that they need has failed: what waits for them would wait for
 * ever. The page says what is missing: none is not an answer here.
 */
export function rowsOrGivenUp<T>(rows: readonly unknown[] | null, needed: PowerSyncCollectionKey[]): T[] | null {
    return liveQueryRows<T>(rows) ?? (hasFailedList(...needed) ? [] : null);
}
