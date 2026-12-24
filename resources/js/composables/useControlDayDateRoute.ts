import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useControlContextStore } from '../store/control-context.store';
import { addDaysToYmd } from '../utilities/control-panel-day-board';
import { useProgramTimezone } from './useProgramTimezone';
import { useProgramToday } from './useProgramToday';

export function useControlDayDateRoute() {
    const route = useRoute();
    const store = useControlContextStore();

    const programId = computed(() => String(route.params.programId ?? '').trim());
    const programTimezone = useProgramTimezone(programId);
    const todayYmd = useProgramToday(programTimezone);

    watch(
        [programId, () => route.query.date],
        ([pid, routeDate]) => {
            if (pid.length === 0) {
                return;
            }
            store.ensureProgram(pid, routeDate);
        },
        { immediate: true },
    );

    /** Choosing today follows it: the date moves on at midnight. Any other date stays. */
    const selectedDateYmd = computed({
        get: (): string => store.getProgramState(programId.value).selectedDateYmd ?? todayYmd.value,
        set: (ymd: string) => {
            store.setSelectedDateYmd(programId.value, ymd === todayYmd.value ? null : ymd);
        },
    });

    const showAllDates = computed({
        get(): boolean {
            const pid = programId.value;
            if (pid.length === 0) {
                return false;
            }
            return store.getProgramState(pid).showAllDates;
        },
        set(value: boolean): void {
            const pid = programId.value;
            if (pid.length === 0) {
                return;
            }
            store.setShowAllDates(pid, value);
        },
    });

    const showFinishedTrips = computed({
        get(): boolean {
            const pid = programId.value;
            if (pid.length === 0) {
                return false;
            }
            return store.getProgramState(pid).showFinishedTrips;
        },
        set(value: boolean): void {
            const pid = programId.value;
            if (pid.length === 0) {
                return;
            }
            store.setShowFinishedTrips(pid, value);
        },
    });

    function shiftSelectedDay(deltaDays: number): void {
        selectedDateYmd.value = addDaysToYmd(selectedDateYmd.value, deltaDays);
    }

    function goPrevDay(): void {
        shiftSelectedDay(-1);
    }

    function goNextDay(): void {
        shiftSelectedDay(1);
    }

    function goToday(): void {
        store.setSelectedDateYmd(programId.value, null);
    }

    return {
        programId,
        programTimezone,
        todayYmd,
        selectedDateYmd,
        showAllDates,
        showFinishedTrips,
        goPrevDay,
        goNextDay,
        goToday,
        shiftSelectedDay,
    };
}
