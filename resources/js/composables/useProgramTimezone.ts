import { computed, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { resolveProgramTimezone } from '../utilities/program-timezone-datetime';
import { useProgram } from './useProgram';

/** Timezone of the program, or the default one while the program is not loaded. */
export function useProgramTimezone(programId: MaybeRefOrGetter<string>): ComputedRef<string> {
    const program = useProgram(programId);

    return computed(() => resolveProgramTimezone(program.value?.timezone));
}
