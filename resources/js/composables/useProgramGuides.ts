import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import type { MaybeRefOrGetter } from 'vue';
import { computed, toValue } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';

/** Live guides of a program, in no particular order. */
export function useProgramGuides(programId: MaybeRefOrGetter<string>) {
    const { guides: guidesCollection } = getAppPowerSyncContext().collections;
    const programIdTrimmed = computed(() => toValue(programId).trim());

    return useLiveQuery(
        (queryBuilder) => {
            const col = guidesCollection.value;
            const pid = programIdTrimmed.value;
            if (!col || pid.length === 0) {
                return undefined;
            }
            return queryBuilder.from({ g: col }).where(({ g }) => eq(g.program_id, pid));
        },
        [guidesCollection, programIdTrimmed],
    );
}
