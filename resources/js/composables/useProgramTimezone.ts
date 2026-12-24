import { computed, type ComputedRef, type Ref } from 'vue';
import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import { resolveProgramTimezone } from '../utilities/program-timezone-datetime';

/** Timezone of the program, or the default one while the program is not loaded. */
export function useProgramTimezone(programId: Ref<string>): ComputedRef<string> {
    const { collections } = getAppPowerSyncContext();

    const { data } = useLiveQuery(
        (qb) => {
            const col = collections.programs.value;
            const pid = programId.value.trim();
            if (!col || pid.length === 0) {
                return undefined;
            }
            return qb
                .from({ p: col })
                .where(({ p }) => eq(p.id, pid))
                .select(({ p }) => ({ timezone: p.timezone }));
        },
        [collections.programs, programId],
    );

    return computed(() =>
        resolveProgramTimezone(liveQueryRows<{ timezone: string | null }>(data.value)[0]?.timezone),
    );
}
