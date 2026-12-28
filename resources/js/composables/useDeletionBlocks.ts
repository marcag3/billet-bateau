import type { Collection } from '@tanstack/db';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { DELETION_RULES, deletionBlock, deletionCaption, type BlockableTable } from '../powersync/deletions';
import { queryRef } from '../powersync/live-query-casts';
import { useLiveQuery } from './useLiveQuery';

/** Says before the click which rows of a table cannot be deleted. `deleteUnused()` asks again at the click. */
export function useDeletionBlocks(table: BlockableTable) {
    const { t } = useI18n();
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

    /** For the rows of a list, in the language of staff. */
    function deletionCaptionOf(id: string): string | undefined {
        return deletionBlockOf(id) ? t(deletionCaption(table)) : undefined;
    }

    return { deletionBlockOf, deletionCaptionOf };
}
