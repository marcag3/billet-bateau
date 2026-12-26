import { computed, toValue, type MaybeRefOrGetter, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import { currentVoyageByTripId } from '../utilities/trip-voyage';
import { isTripSelectableForBooking } from '../utilities/booking-admin-validation';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import {
    joinTripsWithRelationsFrom,
    selectTripWithRelationsProjection,
    type TripWithRelationsRow,
} from '../powersync/joined-queries';
import { liveQueryRows } from '../powersync/live-query-casts';
import { formatTripSelectLabel } from '../utilities/trip-select-label';
import { useProgramTimezone } from './useProgramTimezone';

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

    const { data: tripsRaw } = useLiveQuery(
        (qb) => {
            const tripsCol = powersync.collections.trips.value;
            const productsCol = powersync.collections.products.value;
            const boatTypesCol = powersync.collections.boat_types.value;
            const waterRoutesCol = powersync.collections.water_routes.value;
            const pid = activeProgramIdRef.value.trim();
            if (!tripsCol || !productsCol || !boatTypesCol || !waterRoutesCol || pid.length === 0) {
                return undefined;
            }
            return joinTripsWithRelationsFrom(
                qb,
                tripsCol,
                productsCol,
                boatTypesCol,
                waterRoutesCol,
            )
                .where(({ trip }) => eq(trip.program_id, pid))
                .select(selectTripWithRelationsProjection)
                .orderBy(({ trip }) => trip.scheduled_departure_at, 'asc');
        },
        [
            powersync.collections.trips,
            powersync.collections.products,
            powersync.collections.boat_types,
            powersync.collections.water_routes,
            activeProgramIdRef,
        ],
    );

    const { data: voyagesRaw } = useLiveQuery(
        (qb) => {
            const voyagesCol = powersync.collections.voyages.value;
            const pid = activeProgramIdRef.value.trim();
            if (!voyagesCol || pid.length === 0 || options?.onlyScheduledOrBoardingTrips !== true) {
                return undefined;
            }
            return qb
                .from({ v: voyagesCol })
                .where(({ v }) => eq(v.program_id, pid))
                .select(({ v }) => ({
                    id: v.id,
                    trip_id: v.trip_id,
                    status: v.status,
                }));
        },
        [powersync.collections.voyages, activeProgramIdRef],
    );

    const voyageByTripId = computed(() =>
        currentVoyageByTripId(
            liveQueryRows<{ id: string; trip_id: string | null; status: string | null }>(voyagesRaw.value),
        ),
    );

    const allTripRows = computed(() => liveQueryRows<TripWithRelationsRow>(tripsRaw.value));

    const tripRows = computed((): TripWithRelationsRow[] => {
        if (options?.onlyScheduledOrBoardingTrips !== true) {
            return allTripRows.value;
        }

        const includeIds = new Set(
            toValue(options.alwaysIncludeTripIds ?? [])
                .map((id) => String(id).trim())
                .filter((id) => id.length > 0),
        );

        return allTripRows.value.filter((trip) => {
            const tripId = String(trip.id).trim();
            if (includeIds.has(tripId)) {
                return true;
            }

            return isTripSelectableForBooking(voyageByTripId.value.get(tripId) ?? null);
        });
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
        tripsRaw: tripsRaw as Ref<unknown>,
    };
}
