import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import type { ComputedRef, MaybeRefOrGetter } from 'vue';
import { computed, toValue } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import type { ProgramOutput } from '../powersync/programs.collection';

/** Live program, or null while it is not loaded. */
export function useProgram(programId: MaybeRefOrGetter<string>): ComputedRef<ProgramOutput | null> {
    const { collections } = getAppPowerSyncContext();
    const programIdTrimmed = computed(() => toValue(programId).trim());

    const { data } = useLiveQuery(
        (queryBuilder) => {
            const col = collections.programs.value;
            const pid = programIdTrimmed.value;
            if (!col || pid.length === 0) {
                return undefined;
            }
            return queryBuilder.from({ p: col }).where(({ p }) => eq(p.id, pid));
        },
        [collections.programs, programIdTrimmed],
    );

    return computed(() => liveQueryRows<ProgramOutput>(data.value)[0] ?? null);
}
