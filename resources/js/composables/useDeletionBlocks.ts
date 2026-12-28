import type { Collection } from '@tanstack/db';
import { computed } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { DELETION_RULES, deletionBlock, type BlockableTable } from '../powersync/deletions';
import { queryRef } from '../powersync/live-query-casts';
import { useLiveQuery } from './useLiveQuery';

/** Says before the click which rows of a table cannot be deleted. `deleteUnused()` asks again at the click. */
export function useDeletionBlocks(table: BlockableTable) {
    const { users, column } = DELETION_RULES[table];
    const usersCollection = getAppPowerSyncContext().collections[users];

    const { data } = useLiveQuery(
        (queryBuilder) => {
            const collection = usersCollection.value as unknown as Collection<Record<string, unknown>, string> | null;
            return collection && queryBuilder.from({ user: collection }).select(({ user }) => ({ usedId: queryRef(user)[column] }));
        },
        [usersCollection],
    );
    const usedIds = computed(() => data.value && new Set(data.value.map(({ usedId }) => usedId as unknown)));

    /** The key of the text that tells staff why, null when they can delete the row, and undefined while nobody knows. */
    function deletionBlockOf(id: string): string | null | undefined {
        return usedIds.value === null ? undefined : deletionBlock(table, id, usedIds.value);
    }

    return { deletionBlockOf };
}
