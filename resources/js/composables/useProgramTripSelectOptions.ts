import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { canDoVoyageAction } from '../utilities/trip-voyage';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { formatTripSelectLabel } from '../utilities/trip-select-label';
import { useProgramTimezone } from './useProgramTimezone';
import { useProgramTrips, type ProgramTrip } from './useProgramTrips';

export type ProgramTripSelectOption = {
    value: string;
    label: string;
    waterRouteId?: string;
};

export function useProgramTripSelectOptions(options?: {
    includeWaterRouteId?: boolean;
    /** Keep only trips whose voyage display status is scheduled or boarding. */
    onlyScheduledOrBoardingTrips?: boolean;
    /** Trip ids to keep visible even when not selectable (e.g. a booking's current trip). */
    alwaysIncludeTripIds?: MaybeRefOrGetter<readonly string[]>;
}) {
    const powersync = getAppPowerSyncContext();
    const { locale } = useI18n();
    const activeProgramIdRef = powersync.activeProgramIdRef;

    const programTimezone = useProgramTimezone(activeProgramIdRef);

    const { trips } = useProgramTrips(activeProgramIdRef);

    const tripRows = computed((): ProgramTrip[] => {
        if (options?.onlyScheduledOrBoardingTrips !== true) {
            return trips.value;
        }

        const includeIds = toValue(options.alwaysIncludeTripIds ?? []);

        return trips.value.filter(
            (trip) => includeIds.includes(trip.id) || canDoVoyageAction(trip.voyage, 'addBooking'),
        );
    });

    const tripOptions = computed((): ProgramTripSelectOption[] => {
        const tz = programTimezone.value;
        const loc = String(locale.value);

        return tripRows.value.map((trip) => ({
            value: String(trip.id),
            label: formatTripSelectLabel(trip, tz, loc),
            ...(options?.includeWaterRouteId
                ? { waterRouteId: String(trip.water_route_id ?? '') }
                : {}),
        }));
    });

    return {
        tripOptions,
        tripRows,
        programTimezone,
    };
}
