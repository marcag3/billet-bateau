import { computed, type Ref } from 'vue';
import { useLiveQuery } from './useLiveQuery';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import {
    buildProgramTripDepartureRowsQuery,
    mapControlPanelTripCardRow,
    type TripDepartureAtRow,
} from '../powersync/control-panel-queries';
import {
    reduceTripDepartureDateYmds,
} from '../utilities/control-panel-day-board';
import { parseProgramBookingQuestions } from '../utilities/program-booking-questions';
import { readProgramDateBounds } from '../utilities/program-date-bounds';
import { programDayRange } from '../utilities/program-timezone-datetime';
import { useControlDayDateRoute } from './useControlDayDateRoute';
import { useProgram } from './useProgram';
import { haveTripCardsFailed, useTripCard, useTripCardLoader, useTripCardRows } from './useTripCardRows';

export type ControlPanelTripCardModel = ReturnType<typeof mapControlPanelTripCardRow>;

export function useControlPanelDayBoard(programId: Ref<string>, nowMs: Readonly<Ref<number>>) {
    const powersync = getAppPowerSyncContext();

    const {
        selectedDateYmd,
        showFinishedTrips,
        programTimezone,
        todayYmd,
        shiftSelectedDay,
        goToday: goToToday,
    } = useControlDayDateRoute();

    const { collections } = powersync;
    const { loadCard } = useTripCardLoader(programId);
    const tripCardRows = useTripCardRows(
        programId,
        computed(() => programDayRange(selectedDateYmd.value, programTimezone.value)),
    );

    const program = useProgram(programId);

    const programDateBounds = computed(() => readProgramDateBounds(program.value) ?? { startYmd: '', endYmd: '' });

    const bookingQuestions = computed(() => parseProgramBookingQuestions(program.value?.booking_questions));

    const { data: tripDepartureRowsRaw } = useLiveQuery(
        (queryBuilder) => {
            const tripsCol = collections.trips.value;
            const pid = programId.value.trim();
            if (tripsCol == null || pid.length === 0) {
                return undefined;
            }
            return buildProgramTripDepartureRowsQuery(queryBuilder, tripsCol, pid);
        },
        [collections.trips, programId],
    );

    /** Null until they are loaded. */
    const tripCards = computed((): ControlPanelTripCardModel[] | null =>
        tripCardRows.value && tripCardRows.value.map((row) => mapControlPanelTripCardRow(row, nowMs.value)),
    );

    const areTripCardsMissing = computed(() => tripCards.value === null && haveTripCardsFailed());

    /** For a dialog, which keeps its trip when the day changes at midnight or when the trip moves to another day. */
    const followTripCard = (tripId: Readonly<Ref<string>>) => useTripCard(programId, tripId, nowMs);

    /** Null until they are loaded. */
    const tripDateYmds = computed((): string[] | null => {
        const rows = liveQueryRows<TripDepartureAtRow>(tripDepartureRowsRaw.value);
        return rows && reduceTripDepartureDateYmds(rows, programTimezone.value);
    });

    return {
        selectedDateYmd,
        todayYmd,
        showFinishedTrips,
        tripCards,
        areTripCardsMissing,
        followTripCard,
        loadCard,
        tripDateYmds,
        programDateBounds,
        programTimezone,
        bookingQuestions,
        shiftSelectedDay,
        goToToday,
    };
}
