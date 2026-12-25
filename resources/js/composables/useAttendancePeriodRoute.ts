import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import {
    readAttendancePeriod,
    withAttendancePeriod,
    type AttendancePeriod,
    type AttendanceShortcut,
    type DateRange,
} from '../utilities/attendance-period-route';
import { readControlDayView } from '../utilities/control-context-route';
import { addDaysToYmd } from '../utilities/control-panel-day-board';
import { useControlDayDateRoute } from './useControlDayDateRoute';

type ProgramDates = { start_date: string | null; end_date: string | null };

function isTypedRange(period: AttendancePeriod): period is DateRange {
    return period != null && typeof period === 'object';
}

/** Reads the period of the attendance page from the URL, and changes it by navigating. */
export function useAttendancePeriodRoute() {
    const route = useRoute();
    const router = useRouter();
    const { collections } = getAppPowerSyncContext();
    const { programId, todayYmd, selectedDateYmd } = useControlDayDateRoute();

    const { data: programsRaw } = useLiveQuery(
        (qb) => {
            const col = collections.programs.value;
            return col && programId.value
                ? qb.from({ p: col }).where(({ p }) => eq(p.id, programId.value))
                : undefined;
        },
        [collections.programs, programId],
    );

    const period = computed(() => readAttendancePeriod(route.query));

    const range = computed((): DateRange => {
        if (isTypedRange(period.value)) {
            return period.value;
        }
        switch (period.value) {
            case 'today':
                return { startYmd: todayYmd.value, endYmd: todayYmd.value };
            case 'last7days':
                return { startYmd: addDaysToYmd(todayYmd.value, -6), endYmd: todayYmd.value };
            case 'program': {
                const program = liveQueryRows<ProgramDates>(programsRaw.value)[0];
                return { startYmd: program?.start_date ?? '', endYmd: program?.end_date ?? '' };
            }
            default:
                return { startYmd: selectedDateYmd.value, endYmd: selectedDateYmd.value };
        }
    });

    function isOnlyDay({ startYmd, endYmd }: DateRange, ymd: string): boolean {
        return startYmd === ymd && endYmd === ymd;
    }

    const shortcut = computed((): AttendanceShortcut | null => {
        if (typeof period.value === 'string') {
            return period.value;
        }
        return isOnlyDay(range.value, todayYmd.value) ? 'today' : null;
    });

    /** Typing a date changes it several times: the Back button skips the steps in between. */
    function updatePeriod(next: AttendancePeriod): void {
        const isStillTyping = isTypedRange(period.value) && isTypedRange(next);

        void router[isStillTyping ? 'replace' : 'push']({
            query: withAttendancePeriod(route.query, next),
        });
    }

    function chooseShortcut(next: AttendanceShortcut): void {
        const controlFollowsToday = readControlDayView(route.query).dateYmd == null;

        updatePeriod(next === 'today' && controlFollowsToday ? null : next);
    }

    function chooseRange(next: DateRange): void {
        if (isOnlyDay(next, todayYmd.value)) {
            chooseShortcut('today');
        } else {
            updatePeriod(isOnlyDay(next, selectedDateYmd.value) ? null : next);
        }
    }

    return { range, shortcut, chooseShortcut, chooseRange };
}
