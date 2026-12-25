export type TripDisplayStatus =
    | 'scheduled'
    | 'boarding'
    | 'on_water'
    | 'returned'
    | 'cancelled';

/**
 * How each state of a trip looks everywhere in the staff app. White text must stay readable on the color
 * and the color must stay readable on white (4.5:1). Red is kept for destructive actions and errors, so a
 * cancelled trip is grey, like one that is completed: nothing is left to do on either.
 */
export const TRIP_DISPLAY_STATUS: Record<
    TripDisplayStatus,
    { labelKey: string; icon: string; color: string }
> = {
    scheduled: { labelKey: 'programsControl.tripStatusScheduled', icon: 'event', color: '#2563eb' },
    boarding: { labelKey: 'programsControl.tripStatusBoarding', icon: 'groups', color: '#a16207' },
    on_water: { labelKey: 'programsControl.tripStatusOnWater', icon: 'sailing', color: '#15803d' },
    returned: { labelKey: 'programsControl.tripStatusReturned', icon: 'task_alt', color: '#616161' },
    cancelled: { labelKey: 'programsControl.tripStatusCancelled', icon: 'event_busy', color: '#616161' },
};

/** Shown with the state of a trip that should have left, not instead of it. The same rules of contrast apply. */
export const TRIP_LATE_DISPLAY = { labelKey: 'programsControl.tripLate', icon: 'schedule', color: '#c2410c' };

/** The state of a trip, from the status of its departure. Without a departure, the trip is scheduled. */
export function resolveTripDisplayStatus(
    voyageStatus: string | null | undefined,
): TripDisplayStatus {
    switch (String(voyageStatus ?? '').trim()) {
        case 'ready':
            return 'boarding';
        case 'underway':
            return 'on_water';
        case 'completed':
            return 'returned';
        case 'cancelled':
            return 'cancelled';
        default:
            return 'scheduled';
    }
}

export function tripDisplayStatusLabel(
    voyageStatus: string | null | undefined,
    t: (key: string) => string,
): string {
    return t(TRIP_DISPLAY_STATUS[resolveTripDisplayStatus(voyageStatus)].labelKey);
}

/**
 * Props of the button of a trip in the calendar. A cancelled one is as grey as a cancelled booking, and
 * its dashed border still shows in a block too narrow for the icon.
 */
export function tripEventLook(isCancelled: boolean): { color: string; class?: string } {
    return isCancelled ? { color: 'grey-9', class: 'bg-grey-2 before:border-dashed!' } : { color: 'primary' };
}
