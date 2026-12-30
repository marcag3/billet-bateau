import type { Collection } from '@tanstack/db';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { DELETION_RULES, deletionRule, type BlockableTable, type DeletionRule } from '../powersync/deletions';
import { queryRef } from '../powersync/live-query-casts';
import { useLiveQuery } from './useLiveQuery';

/** Says before the click which rows of a table cannot be deleted. `deleteUnused()` asks again at the click. */
export function useDeletionBlocks(table: BlockableTable) {
    const { t } = useI18n();
    const usedIds = DELETION_RULES[table].map(useUsedIds);

    /** The key of the text that tells staff why, null when they can delete the row, and undefined while nobody knows. */
    function deletionBlockOf(id: string): string | null | undefined {
        const rule = ruleOf(id);
        return rule && rule.reason;
    }

    /** For the rows of a list, in the language of staff. */
    function deletionCaptionOf(id: string): string | undefined {
        const rule = ruleOf(id);
        return rule ? t(rule.caption ?? rule.reason) : undefined;
    }

    function ruleOf(id: string): DeletionRule | null | undefined {
        return deletionRule(table, id, usedIds.map((ids) => ids.value));
    }

    return { deletionBlockOf, deletionCaptionOf };
}

/** The ids that the rows of a rule use, null while they load. */
function useUsedIds({ users, column }: DeletionRule) {
    const usersCollection = getAppPowerSyncContext().collections[users];
    const { data } = useLiveQuery(
        (queryBuilder) => {
            const collection = usersCollection.value as unknown as Collection<Record<string, unknown>, string> | null;
            return collection && queryBuilder.from({ user: collection }).select(({ user }) => ({ usedId: queryRef(user)[column] }));
        },
        [usersCollection],
    );

    return computed(() => data.value && new Set(data.value.map(({ usedId }) => usedId as unknown)));
}
