import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { addDaysToYmd } from '../utilities/program-timezone-datetime';
import {
    readControlDayView,
    withControlDayView,
    type ControlDayView,
} from '../utilities/control-context-route';
import { useProgramTimezone } from './useProgramTimezone';
import { useProgramToday } from './useProgramToday';

/** Reads the day and the filters from the URL, and changes them by navigating. */
export function useControlDayDateRoute() {
    const route = useRoute();
    const router = useRouter();

    const programId = computed(() => String(route.params.programId ?? '').trim());
    const programTimezone = useProgramTimezone(programId);
    const todayYmd = useProgramToday(programTimezone);
    const view = computed(() => readControlDayView(route.query));

    /** The Back button returns to the previous day, so only another day adds a history entry. */
    function updateView(changes: Partial<ControlDayView>): void {
        const next = { ...view.value, ...changes };
        const isSameDay = (next.dateYmd ?? todayYmd.value) === selectedDateYmd.value;

        void router[isSameDay ? 'replace' : 'push']({
            query: withControlDayView(route.query, next),
        });
    }

    /** Choosing today follows it: the date moves on at midnight. Any other date stays. */
    const selectedDateYmd = computed({
        get: (): string => view.value.dateYmd ?? todayYmd.value,
        set: (ymd: string) => {
            updateView({ dateYmd: ymd === todayYmd.value ? null : ymd, showAllDates: false });
        },
    });

    const showAllDates = computed({
        get: (): boolean => view.value.showAllDates,
        set: (value: boolean) => updateView({ showAllDates: value }),
    });

    const showFinishedTrips = computed({
        get: (): boolean => view.value.showFinishedTrips,
        set: (value: boolean) => updateView({ showFinishedTrips: value }),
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
        selectedDateYmd.value = todayYmd.value;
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
