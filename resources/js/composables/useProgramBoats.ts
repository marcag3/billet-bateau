import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import type { MaybeRefOrGetter } from 'vue';
import { computed, toValue } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';

/** Live boats of a program, in no particular order. */
export function useProgramBoats(programId: MaybeRefOrGetter<string>) {
    const { boats: boatsCollection } = getAppPowerSyncContext().collections;
    const programIdTrimmed = computed(() => toValue(programId).trim());

    return useLiveQuery(
        (queryBuilder) => {
            const col = boatsCollection.value;
            const pid = programIdTrimmed.value;
            if (!col || pid.length === 0) {
                return undefined;
            }
            return queryBuilder.from({ b: col }).where(({ b }) => eq(b.program_id, pid));
        },
        [boatsCollection, programIdTrimmed],
    );
}
