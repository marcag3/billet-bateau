import { useLiveQuery } from './useLiveQuery';
import { eq } from '@tanstack/db';
import type { MaybeRefOrGetter } from 'vue';
import { computed, toRaw, toValue } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { buildProgramTripsJoinedSubquery } from '../powersync/control-panel-queries';
import { detailCollection } from '../powersync/given-up-lists';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import { liveQueryRows } from '../powersync/live-query-casts';
import { currentVoyageByTripId } from '../utilities/trip-voyage';

type VoyageRow = { id: string; trip_id: string | null; status: string | null };

export type ProgramTrip = TripWithRelationsRow & {
    /** The current departure, or null when the trip has none. */
    readonly voyage: VoyageRow | null;
};

/**
 * Live trips of a program, by time of departure, or null until they and their departures are loaded. A trip whose
 * product is deleted is left out.
 */
export function useProgramTrips(programId: MaybeRefOrGetter<string>) {
    const { collections } = getAppPowerSyncContext();
    const programIdTrimmed = computed(() => toValue(programId).trim());

    const boatTypes = computed(() => detailCollection('boat_types'));
    const waterRoutes = computed(() => detailCollection('water_routes'));

    const { data: tripRows, isReady: areTripsReady } = useLiveQuery(
        (queryBuilder) => {
            const trips = collections.trips.value;
            const products = collections.products.value;
            const boat_types = boatTypes.value;
            const water_routes = waterRoutes.value;
            const pid = programIdTrimmed.value;
            if (!trips || !products || !boat_types || !water_routes || pid.length === 0) {
                return undefined;
            }
            return buildProgramTripsJoinedSubquery(queryBuilder, { trips, products, boat_types, water_routes }, pid)
                .orderBy(({ trip }) => trip.scheduled_departure_at, 'asc')
                .orderBy(({ trip }) => trip.id, 'asc');
        },
        [collections.trips, collections.products, boatTypes, waterRoutes, programIdTrimmed],
    );

    const { data: voyageRows, isReady: areVoyagesReady } = useLiveQuery(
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

    const voyageByTripId = computed(() => {
        const rows = liveQueryRows<VoyageRow>(voyageRows.value);
        return rows && currentVoyageByTripId(rows);
    });

    /** Not `voyageRows`, which changes with each departure. */
    const isReady = computed(() => areTripsReady.value && areVoyagesReady.value);

    const trips = computed((): ProgramTrip[] | null => {
        const rows = isReady.value ? liveQueryRows<TripWithRelationsRow>(tripRows.value) : null;
        // Without the proxies of Vue, which slow down each read. Every change gives another list.
        return rows && toRaw(rows).map((trip) => ({
            ...trip,
            /** Read on demand: a change of departure leaves alone what only shows the trips. */
            get voyage() {
                return voyageByTripId.value?.get(trip.id) ?? null;
            },
        }));
    });

    return { trips };
}
