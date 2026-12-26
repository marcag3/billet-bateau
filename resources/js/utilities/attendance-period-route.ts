import type { LocationQuery, LocationQueryRaw } from 'vue-router';
import { isValidCalendarDateYmd } from './program-timezone-datetime';

/** Inclusive dates (`YYYY-MM-DD`) in the program's timezone. An empty one sets no limit. */
export type DateRange = { startYmd: string; endYmd: string };

export const ATTENDANCE_SHORTCUTS = ['today', 'last7days', 'program'] as const;

/** A shortcut stays relative in the URL, so that it follows today on another day. */
export type AttendanceShortcut = (typeof ATTENDANCE_SHORTCUTS)[number];

/** Period that staff chose, or `null` for the day of the control pages. */
export type AttendancePeriod = AttendanceShortcut | DateRange | null;

/** While someone types the year 2026, a date field goes through the years 2, 20 and 202. */
export function isCompleteDateYmd(ymd: string): boolean {
    return isValidCalendarDateYmd(ymd) && ymd >= '1000';
}

export function isCompleteDateRange({ startYmd, endYmd }: DateRange): boolean {
    return isCompleteDateYmd(startYmd) && isCompleteDateYmd(endYmd) && startYmd <= endYmd;
}

/** Anything but a known shortcut or two dates in order shows the day of the control pages. */
export function readAttendancePeriod(query: LocationQuery): AttendancePeriod {
    const shortcut = ATTENDANCE_SHORTCUTS.find((value) => value === query.period);
    if (shortcut != null) {
        return shortcut;
    }
    if (typeof query.from !== 'string' || typeof query.to !== 'string') {
        return null;
    }
    const range = { startYmd: query.from, endYmd: query.to };

    return isCompleteDateRange(range) ? range : null;
}

/** The default period stays out of the URL. The other parameters of `query` are kept. */
export function withAttendancePeriod(
    query: LocationQuery,
    period: AttendancePeriod,
): LocationQueryRaw {
    const { period: _period, from: _from, to: _to, ...others } = query;

    if (period == null) {
        return others;
    }

    return typeof period === 'string'
        ? { ...others, period }
        : { ...others, from: period.startYmd, to: period.endYmd };
}
