import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { canDoVoyageAction } from '../utilities/trip-voyage';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { formatTripSelectLabel } from '../utilities/trip-select-label';
import { resolveProgramTimezone } from '../utilities/program-timezone-datetime';
import { useProgramQuery } from './useProgram';
import type { SelectOption } from './useSelectChoices';
import { useProgramTrips, type ProgramTrip } from './useProgramTrips';

export type ProgramTripSelectOption = SelectOption & {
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

    const { program, isReady: isProgramReady } = useProgramQuery(activeProgramIdRef);
    const programTimezone = computed(() => resolveProgramTimezone(program.value?.timezone));

    const { trips } = useProgramTrips(activeProgramIdRef);

    /** Null until they and the program are loaded: a time could be in another timezone. */
    const tripRows = computed((): ProgramTrip[] | null => {
        if (trips.value === null || !isProgramReady.value) {
            return null;
        }
        if (options?.onlyScheduledOrBoardingTrips !== true) {
            return trips.value;
        }

        const includeIds = toValue(options.alwaysIncludeTripIds ?? []);

        return trips.value.filter(
            (trip) => includeIds.includes(trip.id) || canDoVoyageAction(trip.voyage, 'addBooking'),
        );
    });

    const tripOptions = computed((): ProgramTripSelectOption[] | null => {
        const tz = programTimezone.value;
        const loc = String(locale.value);

        return tripRows.value && tripRows.value.map((trip) => ({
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
