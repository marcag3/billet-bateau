import type { ControlPanelTripCardModel } from '../composables/useControlPanelDayBoard';
import { ARRIVAL_DEADLINE_MINUTES } from './arrival-deadline';
import { isSeatReleased, ticketsWithoutPassenger } from './booking-attendance';
import type { TranslatePlural } from './seat-labels';

type TranslateName = (key: string, named: { name: string }) => string;

export const SEAT_RELEASE_MINUTES = ARRIVAL_DEADLINE_MINUTES;

/** Manifest edits allowed only before the trip has departed (not underway / terminal). */
export function isControlPanelManifestModifiable(
    voyage: { status?: string | null } | null,
): boolean {
    const status = String(voyage?.status ?? '').trim();
    return (
        status !== 'underway' && status !== 'completed' && status !== 'cancelled'
    );
}

/** Once the trip has left, only a guest with a booking can be taken off: they then count as absent. */
export function canRemovePassenger(
    voyage: { status?: string | null } | null,
    passenger: { booking_id: string | null },
): boolean {
    return (
        isControlPanelManifestModifiable(voyage) ||
        (voyage?.status === 'underway' && passenger.booking_id !== null)
    );
}

/** Staff may give away the seats of guests who are not here, from 5 minutes before departure. */
export function isSeatReleaseOpen(departureAt: Date | string | null, nowMs: number): boolean {
    if (departureAt == null) {
        return false;
    }
    const departureMs = new Date(departureAt).getTime();
    return nowMs >= departureMs - SEAT_RELEASE_MINUTES * 60 * 1000;
}

export type ControlPanelBookingTicketRow = {
    id: string;
    name: string;
    booking_id: string;
    ticket_type_id: string | null;
    /** The guest answered « Je viens » to a reminder. */
    attendance_confirmed?: boolean;
    /** The guest has not confirmed their email address yet: the seat is held for a limited time. */
    awaiting_confirmation?: boolean;
};

export type ControlPanelPendingBookingGroup = {
    bookingId: string;
    tickets: ControlPanelBookingTicketRow[];
    ticketCount: number;
};

/**
 * `pending` is expected before departure. On a departure that staff cancelled, `wasOnBoard` had boarded
 * and `cancelled` was only expected.
 */
export type ManifestPersonState = 'present' | 'wasOnBoard' | 'pending' | 'absent' | 'released' | 'cancelled';

/** Someone on board, or a ticket nobody boarded with. */
export type ManifestPerson = {
    key: string;
    name: string;
    state: ManifestPersonState;
    ticketTypeId: string | null;
    /** Set once boarded. */
    passengerId: string | null;
    /** Set until boarded. */
    ticket: ControlPanelBookingTicketRow | null;
    /** Boarded or not. Null for a passenger without a known ticket. */
    ticketId: string | null;
    canCheckIn: boolean;
    /** Whether staff can take this passenger off the manifest. */
    canRemove: boolean;
};

/** One line of the trip card: a booking with everyone it covers, or a passenger without a booking. */
export type ManifestEntry = {
    /** Stays the same while the people of the booking board, leave or give their seats away. */
    key: string;
    bookingId: string | null;
    name: string;
    /** In the order of the tickets, whatever their state, then the passengers without a ticket. */
    people: ManifestPerson[];
    /** False once part of the group has boarded: removing would cancel their booking too. */
    canRemoveBooking: boolean;
};

export type ManifestMark =
    | 'present'
    | 'wasOnBoard'
    | 'absent'
    | 'released'
    | 'awaitingConfirmation'
    | 'attendanceConfirmed';

export const MANIFEST_MARKS: Readonly<Record<ManifestMark, { icon: string; color: string; labelKey: string }>> = {
    present: { icon: 'check', color: 'positive', labelKey: 'programsControl.present' },
    wasOnBoard: { icon: 'directions_boat', color: 'primary', labelKey: 'programsControl.wasOnBoard' },
    absent: { icon: 'person_off', color: 'grey-8', labelKey: 'programsControl.absent' },
    released: { icon: 'event_seat', color: 'grey-7', labelKey: 'programsControl.seatReleased' },
    awaitingConfirmation: {
        icon: 'mark_email_unread',
        color: 'orange-10',
        labelKey: 'programsControl.awaitingConfirmation',
    },
    attendanceConfirmed: {
        icon: 'thumb_up',
        color: 'primary',
        labelKey: 'programsControl.attendanceConfirmed',
    },
};

function personDisplayName(raw: unknown): string {
    const trimmed = String(raw ?? '').trim();
    return trimmed.length > 0 ? trimmed : '—';
}

export function groupTicketsByBookingId(
    tickets: ControlPanelBookingTicketRow[],
): ControlPanelPendingBookingGroup[] {
    const byBooking = new Map<string, ControlPanelBookingTicketRow[]>();

    for (const ticket of tickets) {
        const bookingId = String(ticket.booking_id ?? '').trim();
        if (bookingId.length === 0) {
            continue;
        }
        const list = byBooking.get(bookingId) ?? [];
        list.push(ticket);
        byBooking.set(bookingId, list);
    }

    const groups: ControlPanelPendingBookingGroup[] = [];

    for (const [bookingId, bookingTickets] of byBooking) {
        groups.push({ bookingId, tickets: bookingTickets, ticketCount: bookingTickets.length });
    }

    return groups;
}

/** Splits the tickets nobody boarded with: those still holding a seat, and those given away. */
export function splitUnboardedTickets<
    T extends { id: string; booking_id: string | null; released_at?: string | null },
>(
    tickets: readonly T[],
    passengers: readonly { booking_id: string | null; booking_ticket_id?: string | null }[],
): { pending: T[]; released: T[] } {
    const unboarded = ticketsWithoutPassenger(tickets, passengers);
    return {
        pending: unboarded.filter((ticket) => !isSeatReleased(ticket)),
        released: unboarded.filter(isSeatReleased),
    };
}

/**
 * Whether checking these tickets in would put more people than seats on the boat. Pending tickets
 * already hold a seat until departure; released tickets and new walk-ins need a free one.
 */
export function boardingExceedsCapacity(
    card: Pick<ControlPanelTripCardModel, 'voyage' | 'passengers' | 'pendingBookingGroups'>,
    tickets: readonly { id: string }[],
    capacity: number | null,
): boolean {
    if (capacity == null || !Number.isFinite(Number(capacity))) {
        return false;
    }
    const seatedTicketIds = new Set(
        isControlPanelManifestModifiable(card.voyage)
            ? card.pendingBookingGroups.flatMap((group) => group.tickets.map((ticket) => ticket.id))
            : [],
    );
    const newSeats = tickets.filter((ticket) => !seatedTicketIds.has(ticket.id)).length;
    const seatsAfter = card.passengers.length + seatedTicketIds.size + newSeats;

    return seatsAfter > Math.max(0, Math.floor(Number(capacity)));
}

/**
 * Why a ticket that staff were shown can no longer board. `unlisted`: its booking was cancelled, moved or not
 * confirmed in time, or the ticket or the trip was deleted.
 */
export function ticketBoardingBlock(
    ticketId: string,
    card: Pick<
        ControlPanelTripCardModel,
        'passengers' | 'pendingBookingGroups' | 'releasedBookingGroups'
    > | null,
): 'onBoard' | 'unlisted' | null {
    if (card?.passengers.some((passenger) => passenger.booking_ticket_id === ticketId)) {
        return 'onBoard';
    }
    const isListed = [...(card?.pendingBookingGroups ?? []), ...(card?.releasedBookingGroups ?? [])].some(
        (group) => group.tickets.some((ticket) => ticket.id === ticketId),
    );
    return isListed ? null : 'unlisted';
}

function normalizedId(raw: unknown): string | null {
    const id = String(raw ?? '').trim();
    return id.length > 0 ? id : null;
}

/** Ids are ULIDs: this is the order in which the rows were created, on every device. */
function compareByOrderKey(a: { orderKey: string }, b: { orderKey: string }): number {
    return a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0;
}

/** By key, a name that no other item has: « asd2 (3/10) » when ten of them share a name. */
export function distinctNames(
    items: readonly { key: string; orderKey: string; name: string }[],
): Map<string, string> {
    const keysByName = new Map<string, string[]>();
    for (const { key, name } of [...items].sort(compareByOrderKey)) {
        keysByName.set(name, [...(keysByName.get(name) ?? []), key]);
    }

    return new Map(
        [...keysByName].flatMap(([name, keys]) =>
            keys.map((key, index): [string, string] => [
                key,
                keys.length === 1 ? name : `${name} (${index + 1}/${keys.length})`,
            ]),
        ),
    );
}

/** The lines of a trip card, one per booking, in the order: boarded, expected, seats given away. */
export function buildManifestEntries(
    card: Pick<
        ControlPanelTripCardModel,
        | 'voyage'
        | 'passengers'
        | 'pendingBookingGroups'
        | 'releasedBookingGroups'
        | 'ticketTypeIdsByTicketId'
    >,
    capacity: number | null,
): ManifestEntry[] {
    const voyageStatus = String(card.voyage?.status ?? '').trim();
    const underway = voyageStatus === 'underway';
    const departed = underway || voyageStatus === 'completed';
    const cancelled = voyageStatus === 'cancelled';
    const modifiable = isControlPanelManifestModifiable(card.voyage);
    const seatsTaken = card.pendingBookingGroups.reduce(
        (sum, group) => sum + group.ticketCount,
        card.passengers.length,
    );
    const hasFreeSeat = capacity == null || capacity <= 0 || seatsTaken < capacity;

    type OrderedPerson = ManifestPerson & { orderKey: string };
    const peopleByEntry = new Map<string, { bookingId: string | null; people: OrderedPerson[] }>();
    const add = (bookingId: string | null, person: OrderedPerson): void => {
        const key = bookingId == null ? person.key : `booking-${bookingId}`;
        const entry = peopleByEntry.get(key) ?? { bookingId, people: [] };
        entry.people.push(person);
        peopleByEntry.set(key, entry);
    };
    const addTickets = (
        groups: readonly ControlPanelPendingBookingGroup[],
        state: ManifestPersonState,
        canCheckIn: boolean,
    ): void => {
        for (const ticket of groups.flatMap((group) => group.tickets)) {
            add(ticket.booking_id, {
                key: `ticket-${ticket.id}`,
                orderKey: ticket.id,
                name: personDisplayName(ticket.name),
                state,
                ticketTypeId: ticket.ticket_type_id,
                passengerId: null,
                ticket,
                ticketId: ticket.id,
                canCheckIn,
                canRemove: false,
            });
        }
    };

    for (const passenger of card.passengers) {
        const passengerId = String(passenger.id);
        const bookingId = normalizedId(passenger.booking_id);
        const ticketId = normalizedId(passenger.booking_ticket_id);
        add(bookingId, {
            key: `passenger-${passengerId}`,
            // « ~ » sorts after every id.
            orderKey: ticketId ?? `~${passengerId}`,
            name: personDisplayName(passenger.name),
            state: cancelled ? 'wasOnBoard' : 'present',
            ticketTypeId: ticketId == null ? null : (card.ticketTypeIdsByTicketId[ticketId] ?? null),
            passengerId,
            ticket: null,
            ticketId,
            canCheckIn: false,
            canRemove: canRemovePassenger(card.voyage, { booking_id: bookingId }),
        });
    }

    if (departed) {
        // Given away or not, a guest who did not board is absent.
        addTickets(card.pendingBookingGroups, 'absent', underway);
        addTickets(card.releasedBookingGroups, 'absent', underway);
    } else {
        addTickets(card.pendingBookingGroups, cancelled ? 'cancelled' : 'pending', modifiable);
        addTickets(card.releasedBookingGroups, 'released', modifiable && hasFreeSeat);
    }

    const entries = [...peopleByEntry].map(([key, { bookingId, people }]) => {
        const ordered = people.sort(compareByOrderKey);
        return {
            key,
            orderKey: key,
            bookingId,
            name: ordered.find((person) => person.name !== '—')?.name ?? '—',
            people: ordered,
        };
    });
    const personNames = distinctNames(entries.flatMap((entry) => entry.people));
    const groupNames = distinctNames(entries.filter((entry) => entry.people.length > 1));

    return entries.map(({ key, bookingId, name, people }) => {
        const ordered = people.map(
            ({ orderKey: _orderKey, ...person }): ManifestPerson => ({
                ...person,
                name: personNames.get(person.key) ?? person.name,
            }),
        );
        return {
            key,
            bookingId,
            name: ordered.length > 1 ? (groupNames.get(key) ?? name) : ordered[0].name,
            people: ordered,
            canRemoveBooking:
                modifiable &&
                ordered.some((person) => person.state === 'pending') &&
                ordered.every((person) => person.state !== 'present'),
        };
    });
}

/** Who boards from the line of a booking: the guests still expected, else those whose seats were given away. */
export function manifestEntryBoarding(
    entry: ManifestEntry,
): { readmit: boolean; tickets: ControlPanelBookingTicketRow[] } | null {
    const boardable = entry.people.filter((person) => person.canCheckIn);
    const expected = boardable.filter((person) => person.state !== 'released');
    const readmit = expected.length === 0;
    const tickets = (readmit ? boardable : expected).flatMap((person) => person.ticket ?? []);

    return tickets.length > 0 ? { readmit, tickets } : null;
}

export function boardingLabel(readmit: boolean, name: string, t: TranslateName): string {
    return t(readmit ? 'programsControl.readmitName' : 'programsControl.checkInName', { name });
}

/**
 * Name of the button that boards a whole booking. It says how many people it covers, unlike the button of
 * one person who has the name of the group.
 */
export function manifestEntryBoardLabel(entry: ManifestEntry, t: TranslateName): string | undefined {
    const boarding = manifestEntryBoarding(entry);
    if (boarding == null) {
        return undefined;
    }
    const { readmit, tickets } = boarding;
    const onlyPerson =
        tickets.length > 1
            ? undefined
            : entry.people.find((person) => person.ticketId === tickets[0].id);
    return boardingLabel(readmit, onlyPerson?.name ?? `${entry.name} (${tickets.length})`, t);
}

export function manifestPersonMark(person: ManifestPerson): ManifestMark | null {
    if (person.state !== 'pending' && person.state !== 'cancelled') {
        return person.state;
    }
    if (person.ticket?.awaiting_confirmation) {
        return 'awaitingConfirmation';
    }
    return person.ticket?.attendance_confirmed ? 'attendanceConfirmed' : null;
}

/** What the summary of a group does not say: how its expected guests answered. */
export function manifestGroupMark(people: readonly ManifestPerson[]): ManifestMark | null {
    const marks = people.map(manifestPersonMark);
    return (
        (['awaitingConfirmation', 'attendanceConfirmed'] as const).find((mark) => marks.includes(mark)) ??
        null
    );
}

const STATE_COUNT_KEYS: Readonly<Record<ManifestPersonState, string>> = {
    present: 'programsControl.presentCount',
    wasOnBoard: 'programsControl.wasOnBoardCount',
    pending: 'programsControl.pendingCount',
    absent: 'programsControl.absentCount',
    released: 'programsControl.releasedCount',
    cancelled: 'programsControl.ticketCount',
};

/** « 3 présents », « 2 en attente »: one text for each state that someone is in. */
export function manifestStateCounts(
    people: readonly ManifestPerson[],
    t: TranslatePlural,
): string[] {
    return (Object.keys(STATE_COUNT_KEYS) as ManifestPersonState[]).flatMap((state) => {
        const count = people.filter((person) => person.state === state).length;
        return count > 0 ? [t(STATE_COUNT_KEYS[state], { count }, count)] : [];
    });
}
