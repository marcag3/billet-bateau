import { createLiveQueryCollection } from '@tanstack/db';
import { computed, type Ref } from 'vue';
import { useLiveQuery } from './useLiveQuery';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { LocalDataNotReadyError } from '../powersync/local-writes';
import {
    areControlPanelQueryCollectionsReady,
    buildControlPanelTripCardsQuery,
    mapControlPanelTripCardRow,
    type ControlPanelTripCardQueryRow,
    type TripScope,
} from '../powersync/control-panel-queries';

type TripCard = ReturnType<typeof mapControlPanelTripCardRow>;

function useTripCardCollections() {
    const { collections } = getAppPowerSyncContext();

    return computed(() => ({
        trips: collections.trips.value,
        products: collections.products.value,
        boat_types: collections.boat_types.value,
        water_routes: collections.water_routes.value,
        voyages: collections.voyages.value,
        passengers: collections.passengers.value,
        bookings: collections.bookings.value,
        booking_tickets: collections.booking_tickets.value,
        voyage_boat: collections.voyage_boat.value,
        voyage_guide: collections.voyage_guide.value,
    }));
}

/**
 * Live rows behind the trip cards of a program: each trip with its bookings, voyages and passengers. Null until every
 * collection of the query is loaded: a trip could still miss its departure.
 *
 * @param scope Null while it is unknown. Another one reads its own rows at once, never those of the scope before.
 */
export function useTripCardRows(programId: Readonly<Ref<string>>, scope: Readonly<Ref<TripScope | null>>) {
    const queryCollections = useTripCardCollections();
    /** The same trips in another object do not build the query again. */
    const scopeKey = computed(() => JSON.stringify(scope.value));

    const { data, collection } = useLiveQuery(
        (queryBuilder) => {
            const cols = queryCollections.value;
            const trips = JSON.parse(scopeKey.value) as TripScope | null;
            return trips !== null && areControlPanelQueryCollectionsReady(cols, programId.value)
                ? buildControlPanelTripCardsQuery(queryBuilder, cols, programId.value, trips)
                : undefined;
        },
        [queryCollections, programId, scopeKey],
    );

    return computed((): ControlPanelTripCardQueryRow[] | null => {
        // It tells when the rows change, but keeps those of the scope before until the next flush of Vue.
        void data.value;
        const liveRows = collection.value;
        return liveRows?.status === 'ready' ? (liveRows.toArray as unknown as ControlPanelTripCardQueryRow[]) : null;
    });
}

/** The live card of one trip, whatever the day that the page shows. Null once the trip is gone, and until `isReady`. */
export function useTripCard(
    programId: Readonly<Ref<string>>,
    tripId: Readonly<Ref<string>>,
    nowMs: Readonly<Ref<number>>,
) {
    const rows = useTripCardRows(programId, computed(() => ({ tripIds: [tripId.value] })));

    return {
        card: computed((): TripCard | null => {
            const row = rows.value?.[0];
            return row === undefined ? null : mapControlPanelTripCardRow(row, nowMs.value);
        }),
        isReady: computed(() => rows.value !== null),
    };
}

/** The card of a trip from the rows of now, to ask before a write, for any trip of the program. */
export function useTripCardLoader(programId: Readonly<Ref<string>>) {
    const queryCollections = useTripCardCollections();

    /** Waits for every collection, then gives what reads the card of a trip at once. Null when the trip is gone. */
    async function cardReader(): Promise<(tripId: string) => TripCard | null> {
        const cols = queryCollections.value;
        const pid = programId.value;
        if (!areControlPanelQueryCollectionsReady(cols, pid)) {
            throw new LocalDataNotReadyError();
        }
        await Promise.all(Object.values(cols).map((source) => source.preload()));

        return (tripId) => {
            const live = createLiveQueryCollection({
                query: (queryBuilder) => buildControlPanelTripCardsQuery(queryBuilder, cols, pid, { tripIds: [tripId] }),
                startSync: true,
            });
            try {
                if (live.status !== 'ready') {
                    throw new LocalDataNotReadyError();
                }
                const [row] = live.toArray as unknown as ControlPanelTripCardQueryRow[];
                return row === undefined ? null : mapControlPanelTripCardRow(row, Date.now());
            } finally {
                void live.cleanup();
            }
        };
    }

    async function loadCard(tripId: string): Promise<TripCard | null> {
        const readCard = await cardReader();

        return readCard(tripId);
    }

    return { cardReader, loadCard };
}
