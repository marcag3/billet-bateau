import { computed, type Ref } from 'vue';
import { useLiveQuery } from './useLiveQuery';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { LocalDataNotReadyError } from '../powersync/local-writes';
import {
    areControlPanelQueryCollectionsReady,
    buildControlPanelTripCardsQuery,
    mapControlPanelTripCardRow,
    type ControlPanelTripCardQueryRow,
} from '../powersync/control-panel-queries';

/** Live rows behind the trip cards of a program: each trip with its tickets, voyage and passengers. */
export function useTripCardRows(programId: Readonly<Ref<string>>) {
    const { collections } = getAppPowerSyncContext();

    const queryCollections = computed(() => ({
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
        check_ins: collections.check_ins.value,
    }));

    const { data, isReady, collection } = useLiveQuery(
        (queryBuilder) => {
            const cols = queryCollections.value;
            return areControlPanelQueryCollectionsReady(cols, programId.value)
                ? buildControlPanelTripCardsQuery(queryBuilder, cols, programId.value)
                : undefined;
        },
        [queryCollections, programId],
    );

    /** Waits for every collection of the query. */
    async function loadRows(): Promise<ControlPanelTripCardQueryRow[]> {
        const liveRows = collection.value;
        if (!liveRows) {
            throw new LocalDataNotReadyError();
        }
        return (await liveRows.toArrayWhenReady()) as unknown as ControlPanelTripCardQueryRow[];
    }

    /** The card of a trip from the rows of now, to ask before a write. Null once the trip is gone. */
    async function loadCard(tripId: string): Promise<ReturnType<typeof mapControlPanelTripCardRow> | null> {
        const row = (await loadRows()).find(({ id }) => String(id) === tripId);

        return row === undefined ? null : mapControlPanelTripCardRow(row, Date.now());
    }

    return {
        rows: computed(() => (data.value ?? []) as unknown as ControlPanelTripCardQueryRow[]),
        loadRows,
        loadCard,
        /** False until every collection of the query is loaded: a trip could still miss its departure. */
        isReady,
    };
}
