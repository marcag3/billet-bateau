import {
    formatIsoInTimezone,
    formatSpokenTime,
    isoToProgramDateAndTime,
    programTodayYmd,
    isValidCalendarDateYmd,
    toIsoOrNull,
    toTimezoneDateYmd,
    utcDateToYmd,
} from './program-timezone-datetime';
import { distinctNames } from './control-panel-manifest';
import { resolveTripDisplayStatus } from './trip-display-status';
import type { TripSeats } from './trip-seats';
import { isBeforeDeparture, isTripFinished } from './trip-voyage';

export type ControlPanelDayStats = {
    /** Reservations not yet checked in (pre-departure). */
    booked: number;
    /** Passengers checked in and waiting to depart. */
    checkedIn: number;
    /** Passengers on voyages currently underway. */
    onWater: number;
    returned: number;
    /** Sum of booked, checked-in, on-water, and returned passenger counts. */
    totalPassengers: number;
    /** Sum of product capacity across all trips on the selected day. */
    places: number;
};

export type ControlPanelStatsVoyage = {
    id: string;
    trip_id: string | null;
    arrived_at: Date | string | null;
};

type ControlPanelTripIdentity = {
    id: string;
    scheduled_departure_at: string | null;
    product_name?: string | null;
    boatTypeName?: string | null;
};

/** What a screen reader calls a trip. No two trips of the day share one of these texts. */
export type ControlPanelTripNames = {
    /** « 11 h, Rabaska · Boucle ». */
    name: string;
    /** For the buttons: « 11 h », or the whole name when another trip leaves at the same time. */
    departure: string;
};

export function controlPanelProductTitle(trip: ControlPanelTripIdentity): string {
    return String(trip.product_name ?? trip.boatTypeName ?? '—');
}

/** By trip id. Give it every trip of the day, so that hiding some does not rename the others. */
export function controlPanelTripNames(
    trips: readonly ControlPanelTripIdentity[],
    timezone: string,
    locale: string,
): Record<string, ControlPanelTripNames> {
    const items = trips.map((trip) => {
        const key = String(trip.id);
        const time = formatSpokenTime(String(trip.scheduled_departure_at ?? ''), timezone, locale);
        return { key, orderKey: key, time, name: `${time}, ${controlPanelProductTitle(trip)}` };
    });
    const names = distinctNames(items);

    return Object.fromEntries(
        items.map(({ key, time, name: sharedName }) => {
            const name = names.get(key) ?? sharedName;
            const isAloneAtThatTime = items.filter((item) => item.time === time).length === 1;
            return [key, { name, departure: isAloneAtThatTime ? time : name }];
        }),
    );
}

/**
 * When staff plan the departure at another time than the trip: a text to read (« 11:15 ») and one to hear
 * (« 11 h 15 »), with the day if it is not the one of the trip. Null when both show the same time.
 * Deadlines, seat release and reminders follow the time of the trip.
 */
export function plannedDepartureTimes(
    trip: { scheduled_departure_at: Date | string | null },
    voyage: { scheduled_departure_at?: Date | string | null } | null,
    timezone: string,
    locale: string,
): { clock: string; spoken: string } | null {
    const plannedAt = toIsoOrNull(voyage?.scheduled_departure_at);
    if (plannedAt === null) {
        return null;
    }
    const planned = isoToProgramDateAndTime(plannedAt, timezone);
    const ofTrip = isoToProgramDateAndTime(toIsoOrNull(trip.scheduled_departure_at) ?? '', timezone);
    const clock = formatIsoInTimezone(plannedAt, timezone, locale, { hour: '2-digit', minute: '2-digit' });
    const spoken = formatSpokenTime(plannedAt, timezone, locale);

    if (planned.date !== ofTrip.date) {
        const day = (month: 'long' | 'short'): string =>
            formatIsoInTimezone(plannedAt, timezone, locale, { day: 'numeric', month });
        return { clock: `${day('short')} ${clock}`, spoken: `${day('long')}, ${spoken}` };
    }

    return planned.time === ofTrip.time ? null : { clock, spoken };
}

/**
 * The day of a trip that is not today in the program's timezone, else null. Also for a trip of last evening
 * that is still on the water, and for one just after midnight.
 */
export function otherDayOfTrip(
    trip: { scheduled_departure_at: Date | string | null },
    timezone: string,
    nowMs: number,
): string | null {
    const ymd = toTimezoneDateYmd(toIsoOrNull(trip.scheduled_departure_at) ?? '', timezone);

    return ymd === programTodayYmd(timezone, nowMs) ? null : ymd;
}

export function resolveControlPanelDepartedAssignmentLabels(
    boatIds: readonly string[],
    guideIds: readonly string[],
    boatNamesById: Readonly<Record<string, string>>,
    guideNamesById: Readonly<Record<string, string>>,
): { boatLabel: string; guideLabel: string } {
    const namesForIds = (
        ids: readonly string[],
        namesById: Readonly<Record<string, string>>,
    ): string => {
        const labels = ids
            .map((id) => String(namesById[id] ?? '').trim())
            .filter((label) => label.length > 0);
        return labels.length > 0 ? labels.join(', ') : '—';
    };

    return {
        boatLabel: namesForIds(boatIds, boatNamesById),
        guideLabel: namesForIds(guideIds, guideNamesById),
    };
}

/**
 * Whether a trip should have left by now: its time has passed on the clock, to the minute, and nothing says
 * that it left or was cancelled. The planned departure counts when staff set one, since the panel shows it.
 */
export function isTripLate(
    trip: { scheduled_departure_at: Date | string | null },
    voyage: { status?: string | null; scheduled_departure_at?: Date | string | null } | null,
    nowMs: number,
): boolean {
    const departureAt =
        toIsoOrNull(voyage?.scheduled_departure_at) ?? toIsoOrNull(trip.scheduled_departure_at);

    return (
        departureAt !== null &&
        isBeforeDeparture(voyage) &&
        nowMs >= Date.parse(departureAt) + 60_000
    );
}

/** Normalize Quasar QDate output (`YYYY/MM/DD` or `YYYY-MM-DD`) to `YYYY-MM-DD`, or `null` when it is not a real date. */
export function normalizeCalendarYmd(raw: string | null): string | null {
    const ymd = (raw ?? '').trim().replaceAll('/', '-');

    return isValidCalendarDateYmd(ymd) ? ymd : null;
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
    const [y, m, d] = ymd.split('-').map((x) => Number(x));
    return utcDateToYmd(new Date(Date.UTC(y, m - 1, d + deltaDays)));
}

export type TripDepartureAtRow = {
    scheduled_departure_at: string | null;
};

/** Local calendar dates (`YYYY-MM-DD`) with at least one scheduled trip departure. */
export function reduceTripDepartureDateYmds(
    rows: TripDepartureAtRow[] | undefined,
    timezone: string,
): string[] {
    const set = new Set<string>();
    for (const row of rows ?? []) {
        const raw = row.scheduled_departure_at;
        if (raw == null || String(raw).trim() === '') {
            continue;
        }
        const ymd = toTimezoneDateYmd(String(raw), timezone);
        if (ymd != null) {
            set.add(ymd);
        }
    }
    return [...set].sort();
}

export function voyageArrivedOnDateYmd(
    voyage: ControlPanelStatsVoyage,
    dateYmd: string,
    timezone: string,
): boolean {
    if (voyage.arrived_at == null) {
        return false;
    }
    const iso =
        voyage.arrived_at instanceof Date
            ? voyage.arrived_at.toISOString()
            : String(voyage.arrived_at);
    return toTimezoneDateYmd(iso, timezone) === dateYmd;
}

type ControlPanelDayStatsCardInput = {
    seats: Pick<TripSeats, 'awaited' | 'capacity'>;
    passengers: readonly unknown[];
    voyage: { status?: string | null } | null;
};

/** Boarded and expected passengers shown in the departure dialog. */
export function controlPanelDepartureCounts(card: {
    seats: Pick<TripSeats, 'shown'>;
    passengers: readonly unknown[];
}): { boarded: number; expected: number } {
    return {
        boarded: card.passengers.length,
        expected: card.seats.shown,
    };
}

/** A trip that is later than this and did not leave was probably forgotten. */
const LATE_DEPARTURE_LIMIT_MS = 30 * 60_000;

/**
 * The trip to show when today opens: the first one that still has to leave. A trip whose time has passed
 * counts for 30 minutes, if it has guests. After the last departure: the last trip that is not finished,
 * else the last one of the day.
 *
 * @param cards Trips on the screen, in the order of their departures.
 */
export function controlPanelOpeningTripId(
    cards: readonly {
        trip: { id: string; scheduled_departure_at: string | null };
        voyage: { status?: string | null } | null;
        seats: Pick<TripSeats, 'shown'>;
    }[],
    nowMs: number,
): string | null {
    const nextToLeave = cards.find((card) => {
        if (!isBeforeDeparture(card.voyage)) {
            return false;
        }
        const lateMs = nowMs - Date.parse(String(card.trip.scheduled_departure_at));
        return (
            lateMs <= 0 ||
            (lateMs <= LATE_DEPARTURE_LIMIT_MS && card.seats.shown > 0)
        );
    });
    const card =
        nextToLeave ??
        cards.filter(({ voyage }) => !isTripFinished(voyage)).at(-1) ??
        cards.at(-1);

    return card === undefined ? null : String(card.trip.id);
}

/** The first day with a trip after this one. `tripDateYmds` is in order. */
export function nextTripDateYmd(tripDateYmds: readonly string[], ymd: string): string | null {
    return tripDateYmds.find((candidate) => candidate > ymd) ?? null;
}

/** Checked-in passengers waiting to depart (boarding phase only). */
export function controlPanelCardCheckedInStatCount(
    card: ControlPanelDayStatsCardInput,
): number {
    if (card.voyage == null) {
        return 0;
    }

    const displayStatus = resolveTripDisplayStatus(card.voyage.status);
    if (
        displayStatus === 'on_water' ||
        displayStatus === 'returned' ||
        displayStatus === 'cancelled'
    ) {
        return 0;
    }

    return card.passengers.length;
}

/** Derive toolbar stats from all trip cards on the selected day (independent of finished-trip visibility). */
export function computeControlPanelDayStatsFromCards(
    cards: readonly ControlPanelDayStatsCardInput[],
    _dateYmd: string,
): ControlPanelDayStats {
    let booked = 0;
    let checkedIn = 0;
    let onWater = 0;
    let returned = 0;
    let places = 0;
    for (const card of cards) {
        booked += card.seats.awaited;
        checkedIn += controlPanelCardCheckedInStatCount(card);
        places += card.seats.capacity ?? 0;
        if (card.voyage == null) {
            continue;
        }
        const displayStatus = resolveTripDisplayStatus(card.voyage.status);
        if (displayStatus === 'on_water') {
            onWater += card.passengers.length;
        } else if (displayStatus === 'returned') {
            returned += card.passengers.length;
        }
    }
    return {
        booked,
        checkedIn,
        onWater,
        returned,
        totalPassengers: booked + checkedIn + onWater + returned,
        places,
    };
}
