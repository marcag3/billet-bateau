import { computed, type Ref } from 'vue';
import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import {
    buildProgramTripDepartureRowsQuery,
    mapControlPanelTripCardRow,
    tripDepartureMatchesLocalDateYmd,
    type TripDepartureAtRow,
} from '../powersync/control-panel-queries';
import type { ProgramOutput } from '../powersync/programs.collection';
import {
    reduceTripDepartureDateYmds,
} from '../utilities/control-panel-day-board';
import { parseProgramBookingQuestions } from '../utilities/program-booking-questions';
import { useControlDayDateRoute } from './useControlDayDateRoute';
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
    const { rows: tripCardRows, isReady, syncKey } = useTripCardRows(programId);

    const { data: programRowsRaw } = useLiveQuery(
        (queryBuilder) => {
            const col = collections.programs.value;
            const pid = programId.value.trim();
            if (!col || pid.length === 0) {
                return undefined;
            }
            return queryBuilder.from({ p: col }).where(({ p }) => eq(p.id, pid));
        },
        [collections.programs, programId],
    );

    const programDateBounds = computed((): { startYmd: string; endYmd: string } => {
        const row = (programRowsRaw.value ?? [])[0] as unknown as ProgramOutput | undefined;
        const start = row != null ? String(row.start_date ?? '').trim() : '';
        const end = row != null ? String(row.end_date ?? '').trim() : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end)) {
            return { startYmd: start, endYmd: end };
        }
        return { startYmd: '', endYmd: '' };
    });

    const bookingQuestions = computed((): string[] => {
        const row = (programRowsRaw.value ?? [])[0] as unknown as ProgramOutput | undefined;
        if (row == null) {
            return [];
        }
        return parseProgramBookingQuestions(row.booking_questions);
    });

    const { data: tripDepartureRowsRaw } = useLiveQuery(
        (queryBuilder) => {
            const tripsCol = collections.trips.value;
            const pid = programId.value.trim();
            if (tripsCol == null || pid.length === 0) {
                return undefined;
            }
            return buildProgramTripDepartureRowsQuery(queryBuilder, tripsCol, pid);
        },
        [collections.trips, programId, syncKey],
    );

    const tripCards = computed((): ControlPanelTripCardModel[] => {
        const ymd = dayFilterYmd.value;
        return tripCardRows.value
            .filter((row) =>
                tripDepartureMatchesLocalDateYmd(
                    row.scheduled_departure_at,
                    ymd,
                    programTimezone.value,
                ),
            )
            .map((row) => mapControlPanelTripCardRow(row, nowMs.value));
    });

    /** Any trip of the program: an open dialog keeps its trip when the day changes at midnight. */
    function findTripCard(tripId: string): ControlPanelTripCardModel | null {
        const row = tripCardRows.value.find((candidate) => String(candidate.id) === tripId);

        return row == null ? null : mapControlPanelTripCardRow(row, nowMs.value);
    }

    const tripDateYmds = computed((): string[] =>
        reduceTripDepartureDateYmds(
            (tripDepartureRowsRaw.value ?? []) as unknown as TripDepartureAtRow[],
            programTimezone.value,
        ),
    );

    return {
        selectedDateYmd,
        todayYmd,
        isReady,
        showFinishedTrips,
        tripCards,
        findTripCard,
        tripDateYmds,
        programDateBounds,
        programTimezone,
        bookingQuestions,
        shiftSelectedDay,
        goToToday,
    };
}
