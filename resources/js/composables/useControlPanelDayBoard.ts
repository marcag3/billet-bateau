import { computed, type Ref } from 'vue';
import { useLiveQuery } from './useLiveQuery';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import {
    buildProgramTripDepartureRowsQuery,
    mapControlPanelTripCardRow,
    tripDepartureMatchesLocalDateYmd,
    type TripDepartureAtRow,
} from '../powersync/control-panel-queries';
import {
    reduceTripDepartureDateYmds,
} from '../utilities/control-panel-day-board';
import { parseProgramBookingQuestions } from '../utilities/program-booking-questions';
import { readProgramDateBounds } from '../utilities/program-date-bounds';
import { useControlDayDateRoute } from './useControlDayDateRoute';
import { useProgram } from './useProgram';
import { useTripCardRows } from './useTripCardRows';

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

    const dayFilterYmd = computed(() => selectedDateYmd.value.trim());

    const { collections } = powersync;
    const { rows: tripCardRows, loadCard } = useTripCardRows(programId);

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
    const tripCards = computed((): ControlPanelTripCardModel[] | null => {
        const ymd = dayFilterYmd.value;
        return tripCardRows.value === null ? null : tripCardRows.value
            .filter((row) =>
                tripDepartureMatchesLocalDateYmd(
                    row.scheduled_departure_at,
                    ymd,
                    programTimezone.value,
                ),
            )
            .map((row) => mapControlPanelTripCardRow(row, nowMs.value));
    });

    /**
     * Any trip of the program: an open dialog keeps its trip when the day changes at midnight. Null when it is gone,
     * and while `tripCards` load.
     */
    function findTripCard(tripId: string): ControlPanelTripCardModel | null {
        const row = tripCardRows.value?.find((candidate) => String(candidate.id) === tripId);

        return row == null ? null : mapControlPanelTripCardRow(row, nowMs.value);
    }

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
        findTripCard,
        loadCard,
        tripDateYmds,
        programDateBounds,
        programTimezone,
        bookingQuestions,
        shiftSelectedDay,
        goToToday,
    };
}
