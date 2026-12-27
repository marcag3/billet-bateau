import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import type { MaybeRefOrGetter } from 'vue';
import { computed, toRaw, toValue } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { buildProgramTripsJoinedSubquery } from '../powersync/control-panel-queries';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import { liveQueryRows } from '../powersync/live-query-casts';
import { currentVoyageByTripId } from '../utilities/trip-voyage';

type VoyageRow = { id: string; trip_id: string | null; status: string | null };

export type ProgramTrip = TripWithRelationsRow & {
    /** The current departure, or null when the trip has none, and until `isReady`. */
    readonly voyage: VoyageRow | null;
};

/** Live trips of a program, by time of departure. A trip whose product is deleted is left out. */
export function useProgramTrips(programId: MaybeRefOrGetter<string>) {
    const { collections } = getAppPowerSyncContext();
    const programIdTrimmed = computed(() => toValue(programId).trim());

    const { data: tripRows, status: tripsStatus } = useLiveQuery(
        (queryBuilder) => {
            const trips = collections.trips.value;
            const products = collections.products.value;
            const boat_types = collections.boat_types.value;
            const water_routes = collections.water_routes.value;
            const pid = programIdTrimmed.value;
            if (!trips || !products || !boat_types || !water_routes || pid.length === 0) {
                return undefined;
            }
            return buildProgramTripsJoinedSubquery(queryBuilder, { trips, products, boat_types, water_routes }, pid)
                .orderBy(({ trip }) => trip.scheduled_departure_at, 'asc')
                .orderBy(({ trip }) => trip.id, 'asc');
        },
        [collections.trips, collections.products, collections.boat_types, collections.water_routes, programIdTrimmed],
    );

    const { data: voyageRows, status: voyagesStatus } = useLiveQuery(
        (queryBuilder) => {
            const col = collections.voyages.value;
            const pid = programIdTrimmed.value;
            if (!col || pid.length === 0) {
                return undefined;
            }
            return queryBuilder
                .from({ v: col })
                .where(({ v }) => eq(v.program_id, pid))
                .select(({ v }) => ({ id: v.id, trip_id: v.trip_id, status: v.status }));
        },
        [collections.voyages, programIdTrimmed],
    );

    const voyageByTripId = computed(() => currentVoyageByTripId(liveQueryRows<VoyageRow>(voyageRows.value)));

    const trips = computed(() =>
        // Without the proxies of Vue, which slow down each read. Every change gives another list.
        toRaw(liveQueryRows<TripWithRelationsRow>(tripRows.value)).map(
            (trip): ProgramTrip => ({
                ...trip,
                /** Read on demand: a change of departure leaves alone what only shows the trips. */
                get voyage() {
                    return voyageByTripId.value.get(trip.id) ?? null;
                },
            }),
        ),
    );

    /** Whether the trips and their departures are loaded from the device. */
    const isReady = computed(() => tripsStatus.value === 'ready' && voyagesStatus.value === 'ready');

    return { trips, isReady };
}
