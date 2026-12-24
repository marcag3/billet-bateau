import type { LocationQuery, LocationQueryRaw, RouteLocationNormalizedLoaded } from 'vue-router';
import { isValidCalendarDateYmd } from './program-timezone-datetime';

/** The day and filters shared by the control, voyages and bookings pages. They live in the URL only. */
export type ControlDayView = {
    /** Date that staff chose, or `null` to follow today: `useControlDayDateRoute()` resolves it. */
    dateYmd: string | null;
    showAllDates: boolean;
    showFinishedTrips: boolean;
};

/** Anything but one real `YYYY-MM-DD` date follows today. */
export function readControlDayView(query: LocationQuery): ControlDayView {
    const { date } = query;

    return {
        dateYmd: typeof date === 'string' && isValidCalendarDateYmd(date) ? date.trim() : null,
        showAllDates: query.allDates === '1',
        showFinishedTrips: query.finishedTrips === '1',
    };
}

/** Default values stay out of the URL. The other parameters of `query` are kept. */
export function withControlDayView(query: LocationQuery, view: ControlDayView): LocationQueryRaw {
    const { date: _date, allDates: _allDates, finishedTrips: _finishedTrips, ...others } = query;

    return {
        ...others,
        ...(view.dateYmd != null && { date: view.dateYmd }),
        ...(view.showAllDates && { allDates: '1' }),
        ...(view.showFinishedTrips && { finishedTrips: '1' }),
    };
}

/** A page of the same program, on the same day and with the same filters. */
export function controlContextNamedRoute(
    route: RouteLocationNormalizedLoaded,
    name: string,
    params: Record<string, string> = {},
) {
    return {
        name,
        params: {
            programId: String(route.params.programId ?? '').trim(),
            ...params,
        },
        query: withControlDayView({}, readControlDayView(route.query)),
    };
}
