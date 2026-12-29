import { ulid } from 'ulid';
import { ARRIVAL_DEADLINE_MINUTES } from './arrival-deadline';
import { goneIds } from './gone-ids';
import { programTodayYmd, toIsoOrNull, toTimezoneDateYmd } from './program-timezone-datetime';

type TripVoyage = { id: string; status?: string | null };

/** Same order as `VoyageStatus::precedence()` on the server. */
const STATUS_PRECEDENCE = ['underway', 'completed', 'cancelled', 'ready', 'draft'];

function precedence(voyage: TripVoyage): number {
    const index = STATUS_PRECEDENCE.indexOf(String(voyage.status ?? '').trim());
    return index === -1 ? STATUS_PRECEDENCE.length : index;
}

/**
 * The departure of a trip, given all of its departures. A trip has one, but some created offline before
 * departures shared the id of their trip have more.
 */
export function currentTripVoyage<T extends TripVoyage>(voyages: readonly T[]): T | null {
    const [first] = [...voyages].sort(
        (a, b) => precedence(a) - precedence(b) || (a.id < b.id ? -1 : 1),
    );
    return first ?? null;
}

/** The departure of each trip, by the id of the trip. */
export function currentVoyageByTripId<T extends TripVoyage & { trip_id: string | null }>(
    voyages: readonly T[],
): Map<string, T> {
    const voyagesByTripId = new Map<string, T[]>();
    for (const voyage of voyages) {
        if (voyage.trip_id != null) {
            voyagesByTripId.set(voyage.trip_id, [...(voyagesByTripId.get(voyage.trip_id) ?? []), voyage]);
        }
    }

    return new Map(
        [...voyagesByTripId].map(([tripId, tripVoyages]) => [tripId, currentTripVoyage(tripVoyages)!]),
    );
}

/**
 * The departure that an action on a trip reaches, among those of the whole program. Read it when you write:
 * another device may have created, changed or deleted it since the page showed the trip.
 *
 * @param voyageId From the page of one departure, which stays the one to change even if the trip has others.
 */
export function findTripVoyage<T extends TripVoyage & { trip_id: string | null }>(
    voyages: readonly T[],
    tripId: string,
    voyageId?: string,
): T | null {
    return (
        voyages.find((voyage) => voyage.id === voyageId) ??
        currentTripVoyage(voyages.filter((voyage) => voyage.trip_id === tripId))
    );
}

/** A departure, or null for a trip that has none yet: it is still to leave. */
export type Departure = { status?: string | null; trip_id?: string | null } | null;

function statusOf(voyage: Departure): string {
    return String(voyage?.status ?? '').trim();
}

/** Whether the boat left the dock: on the water, or back. A cancelled trip never left. */
export function hasDeparted(voyage: Departure): boolean {
    return ['underway', 'completed'].includes(statusOf(voyage));
}

/** Whether nothing is left to do: back, or cancelled. */
export function isTripFinished(voyage: Departure): boolean {
    return ['completed', 'cancelled'].includes(statusOf(voyage));
}

/** Whether the trip is still to leave. Not the opposite of `hasDeparted()`: a cancelled trip is neither. */
export function isBeforeDeparture(voyage: Departure): boolean {
    return !hasDeparted(voyage) && !isTripFinished(voyage);
}

/** Same rule as `Trip::isRestorable()` on the server: until the end of the day of the trip, for the program. */
function canRestoreTrip(
    trip: { scheduled_departure_at: Date | string | null },
    timezone: string,
    nowMs: number,
): boolean {
    const day = toTimezoneDateYmd(toIsoOrNull(trip.scheduled_departure_at) ?? '', timezone);
    return day === null || programTodayYmd(timezone, nowMs) <= day;
}

type TripMoment = {
    /** Null when the device does not have it: it was deleted, or its product was. Wait for the rows before you ask. */
    trip: { scheduled_departure_at: Date | string | null } | null;
    timezone: string;
    nowMs: number;
};

/** What an action depends on, besides the departure. */
type ActionContext = {
    /** Sell a seat, or move a booking to this trip. */
    addBooking: [];
    /** Cancel a booking alone. `bookingActionBlock()` has the rest of the rule. */
    removeBooking: [];
    /** Give away the seats of guests who are not here. */
    releaseSeats: [moment: Pick<TripMoment, 'trip' | 'nowMs'>];
    board: [];
    /** Take off everyone who boarded with a booking. */
    undoCheckIn: [];
    removePassenger: [passenger: { booking_id: string | null }];
    depart: [];
    revertDeparture: [];
    arrive: [];
    revertArrival: [];
    cancel: [];
    uncancel: [moment: TripMoment];
    /** Change the trip, the route, the planned time, the boats or the guides. */
    edit: [];
    correctTimes: [];
    delete: [];
};

export type VoyageAction = keyof ActionContext;

function leftOrFinished(voyage: Departure): string {
    return isTripFinished(voyage) ? 'programsControl.departureFinished' : 'programsControl.departureAlreadyLeft';
}

function blockUnless(isAllowed: boolean, reason: string): string | null {
    return isAllowed ? null : reason;
}

/** They allow nothing that the server refuses (`VoyageLifecycle`, `ArrivedManifest`). */
const ACTION_BLOCKS: {
    [Action in VoyageAction]: (voyage: Departure, ...context: ActionContext[Action]) => string | null;
} = {
    addBooking: (voyage) =>
        blockUnless(
            isBeforeDeparture(voyage),
            isTripFinished(voyage) ? 'programsControl.walkInTripFinished' : 'programsControl.walkInTripLeft',
        ),
    removeBooking: (voyage) =>
        blockUnless(
            isBeforeDeparture(voyage),
            hasDeparted(voyage)
                ? 'programsControl.cancelBookingAfterDeparture'
                : 'programsControl.cancelBookingTripCancelled',
        ),
    releaseSeats: (voyage, { trip, nowMs }) => {
        if (!isBeforeDeparture(voyage)) {
            return leftOrFinished(voyage);
        }
        const departureAt = trip?.scheduled_departure_at;
        return blockUnless(
            departureAt != null && nowMs >= new Date(departureAt).getTime() - ARRIVAL_DEADLINE_MINUTES * 60_000,
            'programsControl.releaseSeatsTooEarly',
        );
    },
    board: (voyage) => blockUnless(!isTripFinished(voyage), 'programsControl.departureFinished'),
    undoCheckIn: (voyage) =>
        blockUnless(
            !isTripFinished(voyage),
            hasDeparted(voyage)
                ? 'programsControlAdmin.undoBlockedByArrival'
                : 'programsControlAdmin.undoBlockedByCancellation',
        ),
    // Once the trip has left, only a guest with a booking can be taken off: they then count as absent.
    removePassenger: (voyage, { booking_id }) =>
        blockUnless(
            isBeforeDeparture(voyage) || (booking_id !== null && !isTripFinished(voyage)),
            leftOrFinished(voyage),
        ),
    depart: (voyage) => {
        if (!isBeforeDeparture(voyage)) {
            return leftOrFinished(voyage);
        }
        return blockUnless(voyage?.trip_id !== null, 'programsControlAdmin.voyageWithoutTrip');
    },
    revertDeparture: (voyage) =>
        blockUnless(
            statusOf(voyage) === 'underway',
            hasDeparted(voyage) ? 'programsControl.revertDepartArrived' : 'programsControl.arrivalNotOnWater',
        ),
    arrive: (voyage) => blockUnless(statusOf(voyage) === 'underway', 'programsControl.arrivalNotOnWater'),
    revertArrival: (voyage) => blockUnless(statusOf(voyage) === 'completed', 'programsControl.revertArriveGone'),
    cancel: (voyage) => {
        if (!isBeforeDeparture(voyage)) {
            return 'programsControl.cancelTripBlocked';
        }
        return blockUnless(voyage?.trip_id !== null, 'programsControlAdmin.voyageWithoutTrip');
    },
    uncancel: (voyage, { trip, timezone, nowMs }) => {
        if (statusOf(voyage) !== 'cancelled') {
            return 'programsControl.uncancelTripBlocked';
        }
        if (voyage?.trip_id === null || trip === null) {
            return 'programsControlAdmin.cancelledVoyageWithoutTrip';
        }
        return blockUnless(canRestoreTrip(trip, timezone, nowMs), 'programsControl.uncancelTripDayOver');
    },
    edit: (voyage) => blockUnless(!isTripFinished(voyage), 'programsControl.departureFinished'),
    // After the arrival, `edit` blocks the save of these times.
    correctTimes: (voyage) => blockUnless(statusOf(voyage) !== 'cancelled', 'programsControl.departureFinished'),
    // A cancelled departure keeps its trip closed to bookings: staff restore the trip instead. Once its trip
    // is deleted, it has nothing left to restore.
    delete: (voyage) =>
        blockUnless(
            isBeforeDeparture(voyage) || (statusOf(voyage) === 'cancelled' && voyage?.trip_id === null),
            leftOrFinished(voyage),
        ),
};

/**
 * Why staff cannot do this now with the departure of a trip: the key of the text that tells them. Null when
 * they can. Screens and writes ask the same question, writes about the departure of `findTripVoyage()`.
 *
 * Only the state of the departure counts here. Whether a seat is left, or whom a booking still expects, does not.
 */
export function voyageActionBlock<Action extends VoyageAction>(
    voyage: Departure,
    action: Action,
    ...context: ActionContext[Action]
): string | null {
    return ACTION_BLOCKS[action](voyage, ...context);
}

export function canDoVoyageAction<Action extends VoyageAction>(
    voyage: Departure,
    action: Action,
    ...context: ActionContext[Action]
): boolean {
    return voyageActionBlock(voyage, action, ...context) === null;
}

/**
 * Whether the screens offer to depart: from the first guest on board. A write accepts any trip that is still
 * to leave, since another device may have deleted the departure meanwhile.
 */
export function isDepartureOffered(voyage: Departure): boolean {
    return statusOf(voyage) === 'ready' && canDoVoyageAction(voyage, 'depart');
}

/**
 * Why a trip cannot leave with these boats: the key of the text that tells staff. Null when it can: a departure leaves
 * out those that are gone, as long as one is left.
 *
 * @param existingIds The boats of the device, none when it has not loaded them.
 */
export function departureBoatsBlock(
    boatIds: readonly string[],
    existingIds: readonly string[] | null | undefined,
): string | null {
    if (boatIds.length === 0) {
        return 'programsControl.boatsRequired';
    }
    return blockUnless(goneIds(boatIds, existingIds).length < boatIds.length, 'programsControl.boatsGone');
}

/** Tells staff how many boats and guides a departure left out. Empty when it has them all. */
export function leftOutNote(
    t: (key: string, named: Record<string, unknown>, count: number) => string,
    boatCount: number,
    guideCount: number,
): string {
    const count = boatCount + guideCount;
    if (count === 0) {
        return '';
    }
    const boats = t('programsControl.leftOutBoats', { count: boatCount }, boatCount);
    const guides = t('programsControl.leftOutGuides', { count: guideCount }, guideCount);
    const both = t('programsControl.leftOutBoth', { boats, guides }, count);

    return t('programsControl.leftOut', { names: guideCount === 0 ? boats : boatCount === 0 ? guides : both }, count);
}

/** Why staff can neither move the trip forward nor take its last step back, null when they can. */
export function voyageDeadEnd(voyage: Departure, moment: TripMoment): string | null {
    if (hasDeparted(voyage)) {
        return null;
    }
    return isBeforeDeparture(voyage)
        ? voyageActionBlock(voyage, 'cancel')
        : voyageActionBlock(voyage, 'uncancel', moment);
}

/**
 * A departure shares the id of its trip: two offline devices that each create it then upload the same
 * row. The id is only taken when staff moved that departure to another trip.
 */
export function newTripVoyageId(voyages: readonly TripVoyage[], tripId: string): string {
    return voyages.some((voyage) => voyage.id === tripId) ? ulid() : tripId;
}
