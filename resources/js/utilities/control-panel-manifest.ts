import type { ControlPanelTripCardModel } from '../composables/useControlPanelDayBoard';
import { ARRIVAL_DEADLINE_MINUTES } from './arrival-deadline';
import { isSeatReleased, ticketsWithoutPassenger } from './booking-attendance';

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
    displayName: string;
    ticketCount: number;
};

export type ManifestPassengerSlot = {
    kind: 'passenger';
    key: string;
    name: string;
    passengerId: string;
    bookingId: string | null;
};

export type ManifestPendingBookingSlot = {
    kind: 'pendingBooking';
    key: string;
    bookingId: string;
    name: string;
    displayName: string;
    ticketCount: number;
    tickets: ControlPanelBookingTicketRow[];
    canCheckIn: boolean;
    /** False once part of the group has boarded: removing would cancel their booking too. */
    canRemove: boolean;
};

/** Tickets of one booking whose seats were given away; they no longer take a seat. */
export type ManifestReleasedSlot = {
    kind: 'released';
    key: string;
    bookingId: string;
    name: string;
    tickets: ControlPanelBookingTicketRow[];
    /** True while there is a seat left to readmit someone. */
    canCheckIn: boolean;
};

/** Tickets of one booking that did not board before departure. */
export type ManifestAbsentSlot = {
    kind: 'absent';
    key: string;
    bookingId: string;
    name: string;
    ticketCount: number;
    tickets: ControlPanelBookingTicketRow[];
    canCheckIn: boolean;
};

export type ManifestBookedSlot = {
    kind: 'booked';
    key: string;
    name: string;
    ticketId: string;
    bookingId: string;
    tickets: ControlPanelBookingTicketRow[];
    canCheckIn: boolean;
};

export type ManifestEmptySlot = {
    kind: 'empty';
    key: string;
};

export type ManifestOccupiedSlot =
    | ManifestPassengerSlot
    | ManifestPendingBookingSlot
    | ManifestBookedSlot
    | ManifestAbsentSlot
    | ManifestReleasedSlot;

export type ManifestSlot = ManifestOccupiedSlot | ManifestEmptySlot;

function slotDisplayName(raw: unknown): string {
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
        const firstName = bookingTickets
            .map((ticket) => slotDisplayName(ticket.name))
            .find((name) => name !== '—');
        const baseName = firstName ?? '—';
        const ticketCount = bookingTickets.length;
        const displayName =
            ticketCount > 1 ? `${baseName} (${ticketCount})` : baseName;

        groups.push({
            bookingId,
            tickets: bookingTickets,
            displayName,
            ticketCount,
        });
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

function occupiedManifestSeats(
    card: Pick<
        ControlPanelTripCardModel,
        'passengers' | 'bookingTickets' | 'pendingBookingGroups'
    >,
    hasVoyage: boolean,
    manifestModifiable: boolean,
): number {
    if (hasVoyage) {
        let occupied = card.passengers.length;
        if (manifestModifiable) {
            for (const group of card.pendingBookingGroups) {
                occupied += group.ticketCount;
            }
        }
        return occupied;
    }

    return card.bookingTickets.length;
}

export function buildManifestSlots(
    card: Pick<
        ControlPanelTripCardModel,
        | 'voyage'
        | 'passengers'
        | 'bookingTickets'
        | 'pendingBookingGroups'
        | 'releasedBookingGroups'
    >,
    capacity: number,
    manifestModifiable: boolean,
): ManifestSlot[] {
    const slots: ManifestSlot[] = [];
    const hasVoyage = card.voyage != null;
    const voyageStatus = String(card.voyage?.status ?? '').trim();
    const tripCancelled = voyageStatus === 'cancelled';
    const hasDeparted = voyageStatus === 'underway' || voyageStatus === 'completed';

    if (hasVoyage) {
        for (const passenger of card.passengers) {
            const bookingId = String(passenger.booking_id ?? '').trim();
            slots.push({
                kind: 'passenger',
                key: `passenger-${passenger.id}`,
                name: slotDisplayName(passenger.name),
                passengerId: String(passenger.id),
                bookingId: bookingId.length > 0 ? bookingId : null,
            });
        }

        const boardedBookingIds = new Set(
            card.passengers.map((passenger) => String(passenger.booking_id ?? '').trim()),
        );

        if (manifestModifiable) {
            for (const group of card.pendingBookingGroups) {
                slots.push({
                    kind: 'pendingBooking',
                    key: `pending-${group.bookingId}`,
                    bookingId: group.bookingId,
                    name: group.displayName,
                    displayName: group.displayName,
                    ticketCount: group.ticketCount,
                    tickets: group.tickets,
                    canCheckIn: true,
                    canRemove: !boardedBookingIds.has(group.bookingId),
                });
            }
        } else if (tripCancelled) {
            for (const group of groupTicketsByBookingId(card.bookingTickets)) {
                const firstTicket = group.tickets[0];
                if (firstTicket == null) {
                    continue;
                }
                slots.push({
                    kind: 'booked',
                    key: `cancelled-${group.bookingId}`,
                    name: group.displayName,
                    ticketId: firstTicket.id,
                    bookingId: group.bookingId,
                    tickets: group.tickets,
                    canCheckIn: false,
                });
            }
        } else {
            // Given away or not, a guest who did not board is absent.
            const absentTickets = [
                ...card.pendingBookingGroups,
                ...card.releasedBookingGroups,
            ].flatMap((group) => group.tickets);
            for (const group of groupTicketsByBookingId(absentTickets)) {
                slots.push({
                    kind: 'absent',
                    key: `absent-${group.bookingId}`,
                    bookingId: group.bookingId,
                    name: group.displayName,
                    ticketCount: group.ticketCount,
                    tickets: group.tickets,
                    canCheckIn: voyageStatus === 'underway',
                });
            }
        }
    } else {
        for (const group of groupTicketsByBookingId(card.bookingTickets)) {
            const firstTicket = group.tickets[0];
            if (firstTicket == null) {
                continue;
            }
            slots.push({
                kind: 'booked',
                key: `booked-${group.bookingId}`,
                name: group.displayName,
                ticketId: firstTicket.id,
                bookingId: group.bookingId,
                tickets: group.tickets,
                canCheckIn: manifestModifiable,
            });
        }
    }

    const occupiedSeats = occupiedManifestSeats(
        card,
        hasVoyage,
        manifestModifiable,
    );

    if (!hasDeparted) {
        for (const group of card.releasedBookingGroups) {
            slots.push({
                kind: 'released',
                key: `released-${group.bookingId}`,
                bookingId: group.bookingId,
                name: group.displayName,
                tickets: group.tickets,
                canCheckIn: manifestModifiable && (capacity <= 0 || occupiedSeats < capacity),
            });
        }
    }

    const emptyCount =
        manifestModifiable && capacity > 0
            ? Math.max(0, capacity - occupiedSeats)
            : 0;
    for (let index = 0; index < emptyCount; index += 1) {
        slots.push({ kind: 'empty', key: `empty-${index}` });
    }

    return slots;
}
