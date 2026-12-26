import { computed, type ComputedRef, type Ref } from 'vue';
import { programTodayYmd } from '../utilities/program-timezone-datetime';
import { useCurrentTime } from './useCurrentTime';

/** Today's date (`YYYY-MM-DD`) in the program's timezone. It moves on at midnight there. */
export function useProgramToday(programTimezone: Readonly<Ref<string>>): ComputedRef<string> {
    const nowMs = useCurrentTime();

    return computed(() => programTodayYmd(programTimezone.value, nowMs.value));
}
