import { createLiveQueryCollection } from '@tanstack/db';
import { computed, type Ref } from 'vue';
import { useLiveQuery } from './useLiveQuery';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { detailCollection, hasFailedList } from '../powersync/given-up-lists';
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
        boat_types: detailCollection('boat_types'),
        water_routes: detailCollection('water_routes'),
        voyages: collections.voyages.value,
        passengers: collections.passengers.value,
        bookings: collections.bookings.value,
        booking_tickets: collections.booking_tickets.value,
        voyage_boat: detailCollection('voyage_boat'),
        voyage_guide: detailCollection('voyage_guide'),
    }));
}

/** Whether the cards of the trips will never load. Only those of a list of details are shown without it. */
export function haveTripCardsFailed(): boolean {
    return hasFailedList('trips', 'products', 'voyages', 'passengers', 'bookings', 'booking_tickets');
}

/**
 * Live rows behind the trip cards of a program: each trip with its bookings, voyages and passengers. Null until every
 * collection of the query is loaded: a trip could still miss its departure.
 *
 * @param scope Null while it is unknown. Another one reads its own rows at once, never those of the scope before.
 * A new object builds the query again, even for the same trips.
 */
export function useTripCardRows(programId: Readonly<Ref<string>>, scope: Readonly<Ref<TripScope | null>>) {
    const queryCollections = useTripCardCollections();

    const { data, collection } = useLiveQuery(
        (queryBuilder) => {
            const cols = queryCollections.value;
            return scope.value !== null && areControlPanelQueryCollectionsReady(cols, programId.value)
                ? buildControlPanelTripCardsQuery(queryBuilder, cols, programId.value, scope.value)
                : undefined;
        },
        [queryCollections, programId, scope],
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
