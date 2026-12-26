import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { useLiveQuery } from "@tanstack/vue-db";
import { eq } from "@tanstack/db";
import { useQuasar } from "quasar";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { liveQueryRows } from "../powersync/live-query-casts";
import { joinTripsWithRelationsFrom, selectTripWithRelationsProjection } from "../powersync/joined-queries";
import {
    buildProgramBookedTripIdsQuery,
    reduceBookedTripIds,
    type BookedTripIdRow,
} from "../powersync/trips-queries";
import { mediaObjectPublicUrl } from "../utilities/media-url";
import { useProgram } from "./useProgram";
import { useProgramToday } from "./useProgramToday";
import type { TemplateDayOutput } from "../powersync/template-days.collection";
import { addDaysToYmd } from "../utilities/control-panel-day-board";
import { readProgramDateBounds } from "../utilities/program-date-bounds";
import {
    formatIsoInTimezone,
    formatYmd,
    isoToProgramDateAndTime,
    isValidCalendarDateYmd,
    resolveProgramTimezone,
    toTimezoneDateYmd,
    utcDateToYmd,
} from "../utilities/program-timezone-datetime";
import { resolveTripDisplayStatus, tripDisplayStatusLabel } from "../utilities/trip-display-status";
import { currentVoyageByTripId } from "../utilities/trip-voyage";
import {
    assignOverlappingIntervalColumnLayout,
    calendarOpeningTime,
    computeDayCalendarEventPositionStyle,
    normalizeCalendarEventDurationMinutes,
    type DayCalendarLayoutColumns,
} from "../utilities/day-calendar-event-layout";

/** What the calendar reads from its live query of trips, built on `joinTripsWithRelationsFrom`. */
export interface TripCalendarRow {
    id: unknown;
    product_name?: unknown;
    scheduled_departure_at?: unknown;
    capacity?: unknown;
    boatTypeName?: unknown;
    waterRouteName?: unknown;
    waterRouteDurationMinutes?: unknown;
    productBannerObjectKey?: unknown;
}

export interface TripCalendarEventBase {
    id: string;
    /** The time, « Annulé » for a cancelled trip, then the product and its details. */
    title: string;
    /** The time in the language of the page. */
    timeLabel: string;
    productName: string;
    /** The product and its details, then « Annulé » for a cancelled trip. */
    description: string;
    isCancelled: boolean;
    /** Calendar date `YYYY-MM-DD` in the program's timezone. */
    date: string;
    /** `HH:mm` (24h) in the program's timezone, for QCalendar interval positioning. */
    time: string;
    /** Epoch ms at departure (for overlap column layout). */
    startMs: number;
    /** Bar height in minutes (from water route duration). */
    durationMinutes: number;
}

export type TripCalendarEvent = TripCalendarEventBase & DayCalendarLayoutColumns;

/** What « Supprimer les sorties » reaches on a day. */
export interface ClearableTrips {
    /** Without a booking. */
    ids: string[];
    /** How many of them have a voyage, which stays. */
    withVoyageCount: number;
    /** How many trips stay because they have a booking. */
    bookedCount: number;
}

/** QCalendar `#day-body` slot scope helpers (see `getScopeForSlot` in QCalendar). */
export interface DayBodyScope {
    timestamp: { date: string };
    timeStartPos: (time: string, clamp?: boolean) => number | false;
    timeDurationHeight: (minutes: number) => number;
}

export type TripsViewMode = "day" | "week" | "month" | "list";

/** QCalendar month `click-day` payload. */
export interface MonthClickDayPayload {
    scope?: { timestamp?: { date?: string }; outside?: boolean };
}

/**
 * What the trips page shows: the live trips of the program by day, and the navigation driven by the `view`
 * route query. The writes on a day are in `useDayTripsActions()`.
 */
export function useTripsCalendar() {
    const powersync = getAppPowerSyncContext();

    const { t, locale } = useI18n();
    const $q = useQuasar();
    const route = useRoute();
    const router = useRouter();

    const tripsCollection = powersync.collections.trips;
    const productsCollection = powersync.collections.products;
    const boatTypesCollection = powersync.collections.boat_types;
    const waterRoutesCollection = powersync.collections.water_routes;
    const bookingsCollection = powersync.collections.bookings;
    const templateDaysCollection = powersync.collections.template_days;
    const voyagesCollection = powersync.collections.voyages;

    const program = useProgram(powersync.activeProgramIdRef);

    const programDateBounds = computed(
        () => readProgramDateBounds(program.value) ?? { startYmd: "1970-01-01", endYmd: "9999-12-31" },
    );

    function isInProgram(ymd: string): boolean {
        const { startYmd, endYmd } = programDateBounds.value;
        return ymd >= startYmd && ymd <= endYmd;
    }

    const programTimezone = computed(() => resolveProgramTimezone(program.value?.timezone));

    const { data: bookedTripIdRows, isReady: areBookingsReady } = useLiveQuery(
        (queryBuilder) => {
            const col = bookingsCollection.value;
            const pid = powersync.activeProgramIdRef.value.trim();
            if (!col || pid.length === 0) {
                return undefined;
            }
            return buildProgramBookedTripIdsQuery(queryBuilder, col, pid);
        },
        [bookingsCollection, powersync.activeProgramIdRef],
    );

    const { data: voyageRowsRaw, isReady: areVoyagesReady } = useLiveQuery(
        (queryBuilder) => {
            const col = voyagesCollection.value;
            const pid = powersync.activeProgramIdRef.value.trim();
            if (!col || pid.length === 0) {
                return undefined;
            }
            return queryBuilder
                .from({ v: col })
                .where(({ v }) => eq(v.program_id, pid))
                .select(({ v }) => ({ id: v.id, trip_id: v.trip_id, status: v.status }));
        },
        [voyagesCollection, powersync.activeProgramIdRef],
    );

    const bookedTripIds = computed(() =>
        reduceBookedTripIds(liveQueryRows<BookedTripIdRow>(bookedTripIdRows.value)),
    );

    const { data: tripsRaw, isReady: areTripsReady } = useLiveQuery(
        (queryBuilder) => {
            const col = tripsCollection.value;
            const pCol = productsCollection.value;
            const btCol = boatTypesCollection.value;
            const wrCol = waterRoutesCollection.value;

            const pid = powersync.activeProgramIdRef.value.trim();
            if (!col || !pCol || !btCol || !wrCol || pid.length === 0) return undefined;
            return joinTripsWithRelationsFrom(queryBuilder, col, pCol, btCol, wrCol)
                .where(({ trip }) => eq(trip.program_id, pid))
                .select(selectTripWithRelationsProjection)
                .orderBy(({ trip }) => trip.scheduled_departure_at, "asc")
                .orderBy(({ trip }) => trip.id, "asc");
        },
        [
            tripsCollection,
            productsCollection,
            boatTypesCollection,
            waterRoutesCollection,
            powersync.activeProgramIdRef,
        ],
    );

    const { data: templateDaysRaw } = useLiveQuery(
        (queryBuilder) => {
            const col = templateDaysCollection.value;
            const pid = powersync.activeProgramIdRef.value.trim();
            if (!col || pid.length === 0) return undefined;
            return queryBuilder
                .from({ td: col })
                .where(({ td }) => eq(td.program_id, pid))
                .orderBy(({ td }) => td.id, "desc");
        },
        [templateDaysCollection, powersync.activeProgramIdRef],
    );

    const templateDayMenuOptions = computed(() => {
        const list = liveQueryRows<TemplateDayOutput>(templateDaysRaw.value).map((td) => ({
            id: String(td.id),
            name: String(td.name ?? t("templateDaysList.untitled")),
        }));
        list.sort((a, b) =>
            a.name.localeCompare(b.name, locale.value, { sensitivity: "base" }),
        );
        return list;
    });

    const trips = computed(() => {
        const rows = liveQueryRows<TripCalendarRow>(tripsRaw.value);
        return rows.filter((tr) => {
            const raw = tr.scheduled_departure_at;
            if (raw == null || String(raw).trim() === "") {
                return true;
            }
            const ymd = toTimezoneDateYmd(String(raw), programTimezone.value);
            return ymd == null || isInProgram(ymd);
        });
    });

    const voyageByTripId = computed(() =>
        currentVoyageByTripId(
            liveQueryRows<{ id: string; trip_id: string | null; status: string | null }>(voyageRowsRaw.value),
        ),
    );

    function isCancelledTrip(tripId: string): boolean {
        return resolveTripDisplayStatus(voyageByTripId.value.get(tripId)?.status) === "cancelled";
    }

    function productDisplayName(tr: TripCalendarRow): string {
        const name = String(tr.product_name ?? "").trim();
        if (name.length > 0) {
            return name;
        }
        return t("productsList.untitled");
    }

    function tripListProductImageUrl(tr: TripCalendarRow): string {
        const k = tr.productBannerObjectKey;
        return mediaObjectPublicUrl(
            k == null || String(k).trim() === "" ? null : String(k),
        );
    }

    const programId = computed(() => String(route.params.programId ?? "").trim());

    const dateLocale = computed(() =>
        locale.value === "fr" ? "fr-CA" : "en-CA",
    );

    const calendarWeekdays = computed(() =>
        locale.value === "fr" ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6],
    );


    function queryParamToString(raw: unknown): string {
        if (Array.isArray(raw)) {
            return String(raw[0] ?? "").trim();
        }
        return String(raw ?? "").trim();
    }

    /** The seven columns of a week are too narrow to read on a phone. */
    function defaultTripsView(): TripsViewMode {
        return $q.screen.lt.sm ? "day" : "week";
    }

    function normalizeTripsView(raw: unknown): TripsViewMode {
        const v = queryParamToString(raw).toLowerCase();
        if (
            v === "day" ||
            v === "week" ||
            v === "month" ||
            v === "list"
        ) {
            return v;
        }
        return defaultTripsView();
    }

    const tripsViewMode = computed({
        get(): TripsViewMode {
            return normalizeTripsView(route.query.view);
        },
        set(next: TripsViewMode) {
            void router.replace({
                name: "trips",
                params: {
                    programId: String(route.params.programId ?? "").trim(),
                },
                query: {
                    ...route.query,
                    view: next,
                },
            });
        },
    });

    watch(
        () => [route.name, route.query.view] as const,
        () => {
            if (route.name !== "trips") {
                return;
            }
            const str = queryParamToString(route.query.view).toLowerCase();
            const allowed: TripsViewMode[] = ["day", "week", "month", "list"];
            if (!allowed.includes(str as TripsViewMode)) {
                void router.replace({
                    name: "trips",
                    params: {
                        programId: String(route.params.programId ?? "").trim(),
                    },
                    query: { ...route.query, view: defaultTripsView() },
                });
            }
        },
        { immediate: true },
    );

    function clampProgramYmd(ymd: string): string {
        const { startYmd, endYmd } = programDateBounds.value;
        if (ymd < startYmd) {
            return startYmd;
        }
        if (ymd > endYmd) {
            return endYmd;
        }
        return ymd;
    }

    const todayYmd = useProgramToday(programTimezone);

    /** `null` follows today, also past midnight or once the program is loaded. */
    const pickedDateYmd = ref<string | null>(null);

    const selectedDateStr = computed({
        get: (): string => clampProgramYmd(pickedDateYmd.value ?? todayYmd.value),
        set: (ymd: string) => {
            pickedDateYmd.value = ymd === todayYmd.value ? null : ymd;
        },
    });

    const viewToggleOptions = computed(() => [
        { label: t("tripsCalendar.viewDay"), value: "day" as const },
        { label: t("tripsCalendar.viewWeek"), value: "week" as const },
        { label: t("tripsCalendar.viewMonth"), value: "month" as const },
        { label: t("tripsCalendar.viewList"), value: "list" as const },
    ]);

    const mondayFirstWeek = computed(() => locale.value === "fr");

    function startOfWeekYmd(ymd: string, mondayFirst: boolean): string {
        const day = new Date(`${ymd}T00:00:00Z`).getUTCDay();
        const offset = mondayFirst ? (day === 0 ? -6 : 1 - day) : -day;
        return addDaysToYmd(ymd, offset);
    }

    /** « jeudi 24 décembre » */
    function dayLabel(ymd: string): string {
        return formatYmd(ymd, dateLocale.value, { weekday: "long", month: "long", day: "numeric" });
    }

    const calendarTitle = computed(() => {
        if (tripsViewMode.value === "list") {
            return "";
        }
        const ymd = selectedDateStr.value;
        if (tripsViewMode.value === "day") {
            return formatYmd(ymd, dateLocale.value, {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
            });
        }
        if (tripsViewMode.value === "week") {
            const start = startOfWeekYmd(ymd, mondayFirstWeek.value);
            return [start, addDaysToYmd(start, 6)]
                .map((day) => formatYmd(day, dateLocale.value, { dateStyle: "medium" }))
                .join(" – ");
        }
        return formatYmd(ymd, dateLocale.value, {
            month: "long",
            year: "numeric",
        });
    });

    function formatDeparture(tr: { scheduled_departure_at?: unknown }): string {
        const raw = tr.scheduled_departure_at;
        if (raw == null || String(raw) === "") {
            return "—";
        }
        return formatIsoInTimezone(String(raw), programTimezone.value, locale.value === "fr" ? "fr-CA" : "en-CA", {
            dateStyle: "medium",
            timeStyle: "short",
        });
    }

    /** The line under the name of a trip in the list view. */
    function tripSummary(tr: TripCalendarRow): string {
        const parts = [
            [t("tripsList.scheduledDeparture"), formatDeparture(tr)],
            [t("tripsList.capacity"), tr.capacity],
            [t("tripsList.boatType"), tr.boatTypeName],
            [t("tripsList.waterRoute"), tr.waterRouteName],
        ];

        return parts
            .filter(([, value]) => value != null && value !== "")
            .map(([label, value]) => `${label}: ${value}`)
            .join(" · ");
    }

    function parseDepartureDate(raw: unknown): Date | null {
        if (raw == null || String(raw).trim() === "") {
            return null;
        }
        const d = new Date(String(raw));
        if (Number.isNaN(d.getTime())) {
            return null;
        }
        return d;
    }

    function addMonthsClampYmd(ymd: string, delta: number): string {
        const [y, m, d] = ymd.split("-").map((x) => Number(x));
        return clampProgramYmd(utcDateToYmd(new Date(Date.UTC(y, m - 1 + delta, d))));
    }

    function stepProgramCalendar(direction: -1 | 1): string {
        const mode = tripsViewMode.value;
        if (mode === "list") {
            return selectedDateStr.value;
        }
        const cur = selectedDateStr.value;
        if (mode === "day") {
            return clampProgramYmd(addDaysToYmd(cur, direction));
        }
        if (mode === "week") {
            return clampProgramYmd(addDaysToYmd(cur, 7 * direction));
        }
        return addMonthsClampYmd(cur, direction);
    }

    const canCalendarPrev = computed(
        () =>
            tripsViewMode.value !== "list" &&
            stepProgramCalendar(-1) !== selectedDateStr.value,
    );

    const canCalendarNext = computed(
        () =>
            tripsViewMode.value !== "list" &&
            stepProgramCalendar(1) !== selectedDateStr.value,
    );

    function calendarPrev(): void {
        if (tripsViewMode.value === "list") {
            return;
        }
        selectedDateStr.value = stepProgramCalendar(-1);
    }

    function calendarNext(): void {
        if (tripsViewMode.value === "list") {
            return;
        }
        selectedDateStr.value = stepProgramCalendar(1);
    }

    function calendarToday(): void {
        if (tripsViewMode.value === "list") {
            return;
        }
        pickedDateYmd.value = null;
    }

    const tripEvents = computed<TripCalendarEventBase[]>(() => {
        const out: TripCalendarEventBase[] = [];
        for (const tr of trips.value) {
            const start = parseDepartureDate(tr.scheduled_departure_at);
            if (start == null) {
                continue;
            }
            const [timeLabel, ...details] = eventTitleParts(tr, start);
            const isCancelled = isCancelledTrip(String(tr.id));
            const state = isCancelled ? [tripDisplayStatusLabel("cancelled", t)] : [];
            out.push({
                id: String(tr.id),
                title: [timeLabel, ...state, ...details].join(" · "),
                timeLabel,
                productName: productDisplayName(tr),
                description: [...details, ...state].join(" · "),
                isCancelled,
                ...isoToProgramDateAndTime(start.toISOString(), programTimezone.value),
                startMs: start.getTime(),
                durationMinutes: normalizeCalendarEventDurationMinutes(
                    tr.waterRouteDurationMinutes,
                ),
            });
        }
        return out;
    });

    const eventsByDate = computed(() => {
        const map = new Map<string, TripCalendarEventBase[]>();
        for (const ev of tripEvents.value) {
            const list = map.get(ev.date) ?? [];
            list.push(ev);
            map.set(ev.date, list);
        }
        for (const list of map.values()) {
            list.sort((a, b) => a.startMs - b.startMs);
        }
        return map;
    });

    function eventsForDay(date: string): TripCalendarEvent[] {
        const list = eventsByDate.value.get(date) ?? [];
        return assignOverlappingIntervalColumnLayout(list);
    }

    /** The days on the grid of hours. The month and the list have none. */
    const gridDays = computed((): string[] => {
        if (tripsViewMode.value === "day") {
            return [selectedDateStr.value];
        }
        if (tripsViewMode.value === "week") {
            const start = startOfWeekYmd(selectedDateStr.value, mondayFirstWeek.value);
            return Array.from({ length: 7 }, (_, index) => addDaysToYmd(start, index));
        }
        return [];
    });

    const gridPeriodKey = computed(() => `${programId.value}:${gridDays.value.join()}`);

    /** `null` until the trips and the timezone of the program are known. */
    const gridOpeningTime = computed((): string | null => {
        if (!areTripsReady.value || program.value === null) {
            return null;
        }
        return calendarOpeningTime(
            gridDays.value.flatMap((day) => (eventsByDate.value.get(day) ?? []).map((ev) => ev.time)),
        );
    });

    /** The time comes first. */
    function eventTitleParts(tr: TripCalendarRow, departure: Date): string[] {
        const timeFmt = formatIsoInTimezone(
            departure.toISOString(),
            programTimezone.value,
            dateLocale.value,
            { timeStyle: "short" },
        );

        const parts: string[] = [timeFmt, productDisplayName(tr)];

        const rawCap = tr.capacity;
        const capNum =
            rawCap == null || rawCap === ""
                ? null
                : Number(rawCap);
        if (capNum != null && !Number.isNaN(capNum)) {
            parts.push(t("seats.capacity", { cap: capNum }));
        }

        if (tr.boatTypeName != null && String(tr.boatTypeName).trim() !== "") {
            parts.push(String(tr.boatTypeName));
        }

        if (tr.waterRouteName != null && String(tr.waterRouteName).trim() !== "") {
            parts.push(String(tr.waterRouteName));
        }

        return parts;
    }

    function eventPositionStyle(
        scope: DayBodyScope,
        ev: TripCalendarEvent,
    ): Record<string, string> {
        return computeDayCalendarEventPositionStyle(scope, {
            time: ev.time,
            columnIndex: ev.columnIndex,
            columnCount: ev.columnCount,
            durationMinutes: ev.durationMinutes,
        });
    }

    /** `null` until the trips, their bookings and their voyages are known. */
    function clearableTrips(date: string): ClearableTrips | null {
        if (!areTripsReady.value || !areBookingsReady.value || !areVoyagesReady.value) {
            return null;
        }
        const dayIds = (eventsByDate.value.get(date) ?? []).map((ev) => ev.id);
        const ids = dayIds.filter((id) => !bookedTripIds.value.has(id));

        return {
            ids,
            withVoyageCount: ids.filter((id) => voyageByTripId.value.has(id)).length,
            bookedCount: dayIds.length - ids.length,
        };
    }

    function onMonthCalendarClickDay(payload: MonthClickDayPayload): void {
        if (payload.scope?.outside === true) {
            return;
        }
        const dateRaw =
            payload.scope?.timestamp?.date != null
                ? String(payload.scope.timestamp.date).trim()
                : "";
        if (!isValidCalendarDateYmd(dateRaw)) {
            return;
        }
        selectedDateStr.value = clampProgramYmd(dateRaw);
        tripsViewMode.value = "day";
    }

    return {
        t,
        programId,
        trips,
        templateDayMenuOptions,
        dateLocale,
        calendarWeekdays,
        tripsViewMode,
        selectedDateStr,
        todayYmd,
        programTimezone,
        viewToggleOptions,
        calendarTitle,
        canCalendarPrev,
        canCalendarNext,
        calendarPrev,
        calendarNext,
        calendarToday,
        productDisplayName,
        tripListProductImageUrl,
        tripSummary,
        isCancelledTrip,
        eventsForDay,
        eventPositionStyle,
        isInProgram,
        clearableTrips,
        dayLabel,
        gridPeriodKey,
        gridOpeningTime,
        onMonthCalendarClickDay,
    };
}
