import { computed, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { resolveProgramTimezone } from '../utilities/program-timezone-datetime';
import { useProgram } from './useProgram';

/** Timezone of the program. `AppProgramDataGate` waits for it: no page of a program shows in the default one. */
export function useProgramTimezone(programId: MaybeRefOrGetter<string>): ComputedRef<string> {
    const program = useProgram(programId);

    return computed(() => resolveProgramTimezone(program.value?.timezone));
}
