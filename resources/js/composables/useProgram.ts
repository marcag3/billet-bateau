import { useLiveQuery } from './useLiveQuery';
import { eq } from '@tanstack/db';
import type { ComputedRef, MaybeRefOrGetter } from 'vue';
import { computed, toValue } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import type { ProgramOutput } from '../powersync/programs.collection';

/** Live program, and whether its row is loaded: until then, nobody knows that the program is missing. */
export function useProgramQuery(programId: MaybeRefOrGetter<string>): {
    program: ComputedRef<ProgramOutput | null>;
    isReady: ComputedRef<boolean>;
} {
    const { collections } = getAppPowerSyncContext();
    const programIdTrimmed = computed(() => toValue(programId).trim());

    const { data, isReady } = useLiveQuery(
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

    return { program: computed(() => liveQueryRows<ProgramOutput>(data.value)?.[0] ?? null), isReady };
}

/** Live program, or null while it is not loaded: `AppProgramDataGate` waits for it before it shows a page of a program. */
export function useProgram(programId: MaybeRefOrGetter<string>): ComputedRef<ProgramOutput | null> {
    return useProgramQuery(programId).program;
}
