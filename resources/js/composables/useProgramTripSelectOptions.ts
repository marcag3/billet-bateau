import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { canDoVoyageAction } from '../utilities/trip-voyage';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { formatTripSelectLabel } from '../utilities/trip-select-label';
import { programDayRange, resolveProgramTimezone } from '../utilities/program-timezone-datetime';
import { useProgramQuery } from './useProgram';
import type { SelectOption } from './useSelectChoices';
import { useProgramToday } from './useProgramToday';
import { useProgramTrips, type ProgramTrip } from './useProgramTrips';

export type ProgramTripSelectOption = SelectOption & {
    waterRouteId?: string;
};

export function useProgramTripSelectOptions(options?: {
    includeWaterRouteId?: boolean;
    /**
     * Only the trips that take bookings: neither gone nor cancelled, and from today on, in the timezone of the program.
     * The server still accepts a booking for a trip of yesterday, which a device made in time and sends late.
     */
    onlyTripsForBookings?: boolean;
    /** Trip ids to keep visible even when not selectable (e.g. a booking's current trip). */
    alwaysIncludeTripIds?: MaybeRefOrGetter<readonly string[]>;
}) {
    const powersync = getAppPowerSyncContext();
    const { locale } = useI18n();
    const activeProgramIdRef = powersync.activeProgramIdRef;

    const { program, isReady: isProgramReady } = useProgramQuery(activeProgramIdRef);
    const programTimezone = computed(() => resolveProgramTimezone(program.value?.timezone));

    const todayYmd = useProgramToday(programTimezone);

    const { trips } = useProgramTrips(activeProgramIdRef);

    /** Null until they and the program are loaded: a time could be in another timezone. */
    const tripRows = computed((): ProgramTrip[] | null => {
        if (trips.value === null || !isProgramReady.value) {
            return null;
        }
        if (options?.onlyTripsForBookings !== true) {
            return trips.value;
        }

        const includeIds = toValue(options.alwaysIncludeTripIds ?? []);
        const startOfToday = Date.parse(programDayRange(todayYmd.value, programTimezone.value).from);
        const isOver = ({ scheduled_departure_at: departure }: ProgramTrip) =>
            departure !== null && new Date(departure).getTime() < startOfToday;

        return trips.value.filter(
            (trip) => includeIds.includes(trip.id) || (!isOver(trip) && canDoVoyageAction(trip.voyage, 'addBooking')),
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
