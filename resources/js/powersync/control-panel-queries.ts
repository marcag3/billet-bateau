/**
 * Control panel live queries (TanStack DB).
 *
 * Day-scoped joins, includes, and aggregates for the program control panel.
 * Prefer composing queries here over hand-rolled Maps in Vue composables.
 *
 * @see https://tanstack.com/db/latest/docs/guides/live-queries
 */

import {
    count,
    eq,
    toArray,
    type InitialQueryBuilder,
    type QueryResult,
} from '@tanstack/db';
import { joinTripsWithRelationsFrom, type TripWithRelationsRow } from './joined-queries';
import type { ControlPanelQueryCollections } from './control-panel-collection-types';
import { toTimezoneDateYmd } from '../utilities/program-timezone-datetime';
import {
    controlPanelCardOccupiedCount,
    resolveControlPanelTripDisplayStatus,
} from '../utilities/control-panel-day-board';
import { ticketsWithoutPassenger } from '../utilities/booking-attendance';
import { bookingConfirmationState } from '../utilities/booking-confirmation';
import type { VoyageOutput } from './voyages.collection';
import type { PassengerOutput } from './passengers.collection';
import type { BookingTicketOutput } from './booking-tickets.collection';
import { isBookingCancelled } from '../composables/useBookingAdminCrud';
import {
    groupTicketsByBookingId,
    splitUnboardedTickets,
    type ControlPanelBookingTicketRow,
    type ControlPanelPendingBookingGroup,
} from '../utilities/control-panel-manifest';

function isActiveBookingRow(booking: { deleted_at?: unknown }): boolean {
    return !isBookingCancelled(
        booking.deleted_at == null ? null : String(booking.deleted_at),
    );
}

export type { ControlPanelQueryCollections } from './control-panel-collection-types';

export type ControlPanelDayStatsRow = {
    metric: 'booked' | 'manifestCount' | 'returned';
    value: number;
};

const DAY_STATS_METRICS = ['booked', 'manifestCount', 'returned'] as const;

type VoyageBoatPivotRow = { id: string; boat_id: string | null };
type VoyageGuidePivotRow = { id: string; guide_id: string | null };

type VoyageIncludeRow = VoyageOutput & {
    passengers: PassengerIncludeRow[];
    voyageBoatPivotIds: VoyageBoatPivotRow[];
    voyageGuidePivotIds: VoyageGuidePivotRow[];
};

export function tripDepartureMatchesLocalDateYmd(
    scheduledDepartureAt: unknown,
    dateYmd: string,
    timezone: string,
): boolean {
    if (scheduledDepartureAt == null || String(scheduledDepartureAt).trim() === '') {
        return false;
    }
    const local = toTimezoneDateYmd(String(scheduledDepartureAt), timezone);
    return local != null && local === dateYmd.trim();
}

export function passengerOnReturnedVoyage(voyage: Pick<VoyageOutput, 'status'>): boolean {
    return resolveControlPanelTripDisplayStatus(voyage) === 'returned';
}

function programTripWhere(
    programId: string,
): (row: Record<string, Record<string, unknown>>) => ReturnType<typeof eq> {
    const pid = programId.trim();
    return ({ trip }) => eq(trip.program_id, pid);
}

/**
 * Subquery: all program trips with product / boat type / water route relations.
 * Day filtering is applied in Vue (see `useControlPanelDayBoard`) so results stay
 * live when PowerSync collections finish syncing after the query is first built.
 */
export function buildProgramTripsJoinedSubquery(
    qb: InitialQueryBuilder,
    cols: ControlPanelQueryCollections,
    programId: string,
) {
    return joinTripsWithRelationsFrom(
        qb,
        cols.trips,
        cols.products,
        cols.boat_types,
        cols.water_routes,
    )
        .where(programTripWhere(programId))
        .select(({ trip, product, boatType, waterRoute }) => ({
            id: trip.id,
            program_id: trip.program_id,
            product_id: trip.product_id,
            product_name: product.name,
            scheduled_departure_at: trip.scheduled_departure_at,
            boat_type_id: product.boat_type_id,
            water_route_id: product.water_route_id,
            capacity: product.capacity,
            boatTypeName: boatType.name,
            waterRouteName: waterRoute.name,
            waterRouteDurationMinutes: waterRoute.duration_minutes,
            productBannerObjectKey: product.banner_object_key,
        }));
}

/** Used by day-stats union query only; trip cards filter by date in Vue. */
export function buildTripsForProgramDayQuery(
    qb: InitialQueryBuilder,
    cols: ControlPanelQueryCollections,
    programId: string,
    dateYmd: string,
    timezone: string,
) {
    const ymd = dateYmd.trim();
    return buildProgramTripsJoinedSubquery(qb, cols, programId).fn.where((row) => {
        const tripRow = row as unknown as TripWithRelationsRow & {
            trip?: { scheduled_departure_at?: unknown };
        };
        const dep =
            tripRow.trip?.scheduled_departure_at ?? tripRow.scheduled_departure_at;
        return tripDepartureMatchesLocalDateYmd(dep, ymd, timezone);
    });
}

/**
 * Day-level counts via unionAll of three aggregate branches (requires @tanstack/db >= 0.6.7).
 */
export function buildControlPanelDayStatsQuery(
    qb: InitialQueryBuilder,
    cols: ControlPanelQueryCollections,
    programId: string,
    dateYmd: string,
    timezone: string,
) {
    const tripsForDay = buildTripsForProgramDayQuery(qb, cols, programId, dateYmd, timezone);
    const bookedBranch = qb
        .from({ ticket: cols.booking_tickets })
        .innerJoin({ booking: cols.bookings }, ({ ticket, booking }) =>
            eq(ticket.booking_id, booking.id),
        )
        .innerJoin({ bookedDayTrip: tripsForDay }, ({ booking, bookedDayTrip }) =>
            eq(booking.trip_id, bookedDayTrip.id),
        )
        .fn.where((row) => isActiveBookingRow(row.booking as { deleted_at?: unknown }))
        .select(({ ticket }) => ({
            metric: 'booked' as const,
            value: count(ticket.id),
        }));

    const manifestBranch = qb
        .from({ manifestPassenger: cols.passengers })
        .innerJoin({ manifestVoyage: cols.voyages }, ({ manifestPassenger, manifestVoyage }) =>
            eq(manifestPassenger.voyage_id, manifestVoyage.id),
        )
        .innerJoin({ manifestDayTrip: tripsForDay }, ({ manifestVoyage, manifestDayTrip }) =>
            eq(manifestVoyage.trip_id, manifestDayTrip.id),
        )
        .select(({ manifestPassenger }) => ({
            metric: 'manifestCount' as const,
            value: count(manifestPassenger.id),
        }));

    const returnedBranch = qb
        .from({ returnedPassenger: cols.passengers })
        .innerJoin({ returnedVoyage: cols.voyages }, ({ returnedPassenger, returnedVoyage }) =>
            eq(returnedPassenger.voyage_id, returnedVoyage.id),
        )
        .innerJoin({ returnedDayTrip: tripsForDay }, ({ returnedVoyage, returnedDayTrip }) =>
            eq(returnedVoyage.trip_id, returnedDayTrip.id),
        )
        .fn.where((row) =>
            passengerOnReturnedVoyage(row.returnedVoyage as unknown as VoyageOutput),
        )
        .select(({ returnedPassenger }) => ({
            metric: 'returned' as const,
            value: count(returnedPassenger.id),
        }));

    return qb.unionAll(bookedBranch, manifestBranch, returnedBranch);
}

export function reduceDayStatsRows(
    rows: ControlPanelDayStatsRow[] | undefined,
): { booked: number; manifestCount: number; returned: number } {
    const totals = {
        booked: 0,
        manifestCount: 0,
        returned: 0,
    };
    for (const row of rows ?? []) {
        const metric = row.metric;
        if (!DAY_STATS_METRICS.includes(metric)) {
            continue;
        }
        totals[metric] = Number(row.value ?? 0);
    }
    return totals;
}

/**
 * Day trips with nested includes: booking tickets and voyage (passengers + pivots).
 * The booking include starts from `booking_tickets`: rows are keyed by the `from` source, and starting
 * from `bookings` makes the whole query fail as soon as one booking has several tickets.
 */
export function buildControlPanelTripCardsQuery(
    qb: InitialQueryBuilder,
    cols: ControlPanelQueryCollections,
    programId: string,
) {
    const programTrips = buildProgramTripsJoinedSubquery(qb, cols, programId);

    return qb
        .from({ trip: programTrips })
        .orderBy(({ trip }) => trip.scheduled_departure_at, 'asc')
        .select(({ trip }) => ({
            id: trip.id,
            program_id: trip.program_id,
            product_id: trip.product_id,
            product_name: trip.product_name,
            scheduled_departure_at: trip.scheduled_departure_at,
            boat_type_id: trip.boat_type_id,
            water_route_id: trip.water_route_id,
            capacity: trip.capacity,
            boatTypeName: trip.boatTypeName,
            waterRouteName: trip.waterRouteName,
            waterRouteDurationMinutes: trip.waterRouteDurationMinutes,
            productBannerObjectKey: trip.productBannerObjectKey,
            bookingTickets: toArray(
                qb
                    .from({ ticket: cols.booking_tickets })
                    .innerJoin({ booking: cols.bookings }, ({ ticket, booking }) =>
                        eq(ticket.booking_id, booking.id),
                    )
                    .where(({ booking }) => eq(booking.trip_id, trip.id))
                    .select(({ ticket, booking }) => ({
                        id: ticket.id,
                        booking_id: ticket.booking_id,
                        ticket_type_id: ticket.ticket_type_id,
                        name: ticket.name,
                        email: ticket.email,
                        country: ticket.country,
                        custom_fields: ticket.custom_fields,
                        waiver_confirmation_id: ticket.waiver_confirmation_id,
                        released_at: ticket.released_at,
                        booking_deleted_at: booking.deleted_at,
                        booking_attendance_confirmed_at: booking.attendance_confirmed_at,
                        booking_confirmation_expires_at: booking.confirmation_expires_at,
                    })),
            ),
            voyage: toArray(
                qb
                    .from({ voyage: cols.voyages })
                    .where(({ voyage }) => eq(voyage.trip_id, trip.id))
                    .orderBy(({ voyage }) => voyage.id, 'asc')
                    .limit(1)
                    .select(({ voyage }) => ({
                        id: voyage.id,
                        program_id: voyage.program_id,
                        user_id: voyage.user_id,
                        trip_id: voyage.trip_id,
                        water_route_id: voyage.water_route_id,
                        scheduled_departure_at: voyage.scheduled_departure_at,
                        started_at: voyage.started_at,
                        arrived_at: voyage.arrived_at,
                        status: voyage.status,
                        passengers: toArray(
                            qb
                                .from({ passenger: cols.passengers })
                                .leftJoin({ booking: cols.bookings }, ({ passenger, booking }) =>
                                    eq(passenger.booking_id, booking.id),
                                )
                                .where(({ passenger }) => eq(passenger.voyage_id, voyage.id))
                                .select(({ passenger, booking }) => ({
                                    id: passenger.id,
                                    voyage_id: passenger.voyage_id,
                                    name: passenger.name,
                                    booking_id: passenger.booking_id,
                                    booking_ticket_id: passenger.booking_ticket_id,
                                    check_in_id: passenger.check_in_id,
                                    notes: passenger.notes,
                                    booking_deleted_at: booking.deleted_at,
                                })),
                        ),
                        voyageBoatPivotIds: toArray(
                            qb
                                .from({ voyageBoat: cols.voyage_boat })
                                .where(({ voyageBoat }) => eq(voyageBoat.voyage_id, voyage.id))
                                .select(({ voyageBoat }) => ({
                                    id: voyageBoat.id,
                                    boat_id: voyageBoat.boat_id,
                                })),
                        ),
                        voyageGuidePivotIds: toArray(
                            qb
                                .from({ voyageGuide: cols.voyage_guide })
                                .where(({ voyageGuide }) => eq(voyageGuide.voyage_id, voyage.id))
                                .select(({ voyageGuide }) => ({
                                    id: voyageGuide.id,
                                    guide_id: voyageGuide.guide_id,
                                })),
                        ),
                    })),
            ),
        }));
}

function firstRowOrValue<T>(value: T | T[] | { toArray: T[] } | null | undefined): T | null {
    if (value == null) {
        return null;
    }
    if (Array.isArray(value)) {
        return value[0] ?? null;
    }
    if (typeof value === 'object' && 'toArray' in value) {
        const rows = (value as { toArray: T[] }).toArray;
        return rows[0] ?? null;
    }
    return value;
}

function asArray<T>(value: T[] | { toArray?: T[] | (() => T[]) } | null | undefined): T[] {
    if (value == null) {
        return [];
    }
    if (Array.isArray(value)) {
        return value;
    }
    const nested = value.toArray;
    if (typeof nested === 'function') {
        return nested.call(value);
    }
    if (Array.isArray(nested)) {
        return nested;
    }
    return [];
}

type BookingTicketIncludeRow = BookingTicketOutput & {
    booking_deleted_at?: string | null;
    booking_attendance_confirmed_at?: string | null;
    booking_confirmation_expires_at?: string | null;
};

type PassengerIncludeRow = PassengerOutput & { booking_deleted_at?: string | null };

function normalizeBookingTicketRow(raw: unknown): BookingTicketIncludeRow {
    const row = raw as Record<string, unknown>;
    const ticket =
        row.ticket != null && typeof row.ticket === 'object'
            ? (row.ticket as Record<string, unknown>)
            : row;

    const bookingDeletedAt =
        ticket.booking_deleted_at != null
            ? String(ticket.booking_deleted_at)
            : row.booking_deleted_at != null
              ? String(row.booking_deleted_at)
              : null;

    return {
        id: String(ticket.id ?? row.id ?? ''),
        booking_id:
            ticket.booking_id != null
                ? String(ticket.booking_id)
                : row.booking_id != null
                  ? String(row.booking_id)
                  : null,
        ticket_type_id:
            ticket.ticket_type_id != null
                ? String(ticket.ticket_type_id)
                : row.ticket_type_id != null
                  ? String(row.ticket_type_id)
                  : null,
        name:
            ticket.name != null
                ? String(ticket.name)
                : row.name != null
                  ? String(row.name)
                  : null,
        email:
            ticket.email != null
                ? String(ticket.email)
                : row.email != null
                  ? String(row.email)
                  : null,
        country:
            ticket.country != null
                ? String(ticket.country)
                : row.country != null
                  ? String(row.country)
                  : null,
        custom_fields:
            ticket.custom_fields != null
                ? String(ticket.custom_fields)
                : row.custom_fields != null
                  ? String(row.custom_fields)
                  : null,
        waiver_confirmation_id:
            ticket.waiver_confirmation_id != null
                ? String(ticket.waiver_confirmation_id)
                : row.waiver_confirmation_id != null
                  ? String(row.waiver_confirmation_id)
                  : null,
        released_at:
            ticket.released_at != null
                ? String(ticket.released_at)
                : row.released_at != null
                  ? String(row.released_at)
                  : null,
        booking_deleted_at: bookingDeletedAt,
        booking_attendance_confirmed_at:
            ticket.booking_attendance_confirmed_at != null
                ? String(ticket.booking_attendance_confirmed_at)
                : null,
        booking_confirmation_expires_at:
            ticket.booking_confirmation_expires_at != null
                ? String(ticket.booking_confirmation_expires_at)
                : null,
    };
}

function passengersExcludingCancelledBookings(
    passengers: PassengerIncludeRow[],
): PassengerIncludeRow[] {
    return passengers.filter((passenger) => !isBookingCancelled(passenger.booking_deleted_at));
}

/**
 * Leaves out the tickets of bookings that were not confirmed in time: they hold no seat, and nobody
 * expects these guests. Whoever boarded with such a booking stays.
 */
function withoutExpiredTickets(
    tickets: BookingTicketIncludeRow[],
    passengers: readonly PassengerIncludeRow[],
    nowMs: number,
): BookingTicketIncludeRow[] {
    const expiredTicketIds = new Set(
        ticketsWithoutPassenger(tickets, passengers)
            .filter(
                (ticket) =>
                    bookingConfirmationState(ticket.booking_confirmation_expires_at, nowMs) ===
                    'expired',
            )
            .map((ticket) => ticket.id),
    );

    return tickets.filter((ticket) => !expiredTicketIds.has(ticket.id));
}

function isTripCancelled(voyage: VoyageOutput | null): boolean {
    return String(voyage?.status ?? '').trim() === 'cancelled';
}

function bookingTicketsForTripCard(
    tickets: BookingTicketIncludeRow[],
    voyage: VoyageOutput | null,
): BookingTicketIncludeRow[] {
    if (isTripCancelled(voyage)) {
        return tickets;
    }

    return tickets.filter(
        (ticket) => !isBookingCancelled(ticket.booking_deleted_at),
    );
}

function activeBookingTickets(
    tickets: readonly BookingTicketIncludeRow[],
): BookingTicketIncludeRow[] {
    return tickets.filter(
        (ticket) => !isBookingCancelled(ticket.booking_deleted_at),
    );
}

function passengersForTripCard(
    passengers: PassengerIncludeRow[],
    voyage: VoyageOutput | null,
): PassengerIncludeRow[] {
    if (isTripCancelled(voyage)) {
        return passengers;
    }

    return passengersExcludingCancelledBookings(passengers);
}

function bookingTicketDisplayName(ticket: BookingTicketOutput): string {
    const name = String(ticket.name ?? '').trim();
    if (name.length > 0) {
        return name;
    }
    const email = String(ticket.email ?? '').trim();
    if (email.length > 0) {
        return email;
    }
    return '—';
}

function toBookingTicketRow(ticket: BookingTicketIncludeRow): ControlPanelBookingTicketRow {
    return {
        id: String(ticket.id),
        name: bookingTicketDisplayName(ticket),
        booking_id: String(ticket.booking_id ?? ''),
        ticket_type_id: ticket.ticket_type_id,
        attendance_confirmed: ticket.booking_attendance_confirmed_at != null,
        awaiting_confirmation: ticket.booking_confirmation_expires_at != null,
    };
}

function extractVoyageInclude(voyage: ControlPanelTripCardQueryRow['voyage']): VoyageIncludeRow | null {
    return firstRowOrValue(
        voyage as unknown as
            | VoyageIncludeRow
            | VoyageIncludeRow[]
            | { toArray: VoyageIncludeRow[] }
            | null
            | undefined,
    );
}

function stripVoyageInclude(voyageInclude: VoyageIncludeRow): VoyageOutput {
    const {
        passengers: _passengers,
        voyageBoatPivotIds: _voyageBoatPivotIds,
        voyageGuidePivotIds: _voyageGuidePivotIds,
        ...voyage
    } = voyageInclude;
    return voyage;
}

export function mapControlPanelTripCardRow(
    row: ControlPanelTripCardQueryRow,
    nowMs: number,
): {
    trip: TripWithRelationsRow;
    voyage: VoyageOutput | null;
    passengers: PassengerOutput[];
    bookedTicketNames: string[];
    bookedCount: number;
    activeBookedCount: number;
    bookingTickets: ControlPanelBookingTicketRow[];
    pendingBookingGroups: ControlPanelPendingBookingGroup[];
    /** Not checked in, seat given away: they take no seat unless they are readmitted. */
    releasedBookingGroups: ControlPanelPendingBookingGroup[];
    activePassengers: PassengerOutput[];
    activePendingBookingGroups: ControlPanelPendingBookingGroup[];
    voyageBoatPivotIds: string[];
    voyageGuidePivotIds: string[];
    initialBoatIds: string[];
    initialGuideIds: string[];
} {
    const voyageInclude = extractVoyageInclude(row.voyage);
    const voyage: VoyageOutput | null = voyageInclude
        ? stripVoyageInclude(voyageInclude)
        : null;
    const allPassengers = asArray(voyageInclude?.passengers);
    const allTickets = withoutExpiredTickets(
        asArray(row.bookingTickets).map(normalizeBookingTicketRow),
        allPassengers,
        nowMs,
    );
    const tickets = bookingTicketsForTripCard(allTickets, voyage);
    const activeTickets = activeBookingTickets(allTickets);
    const names: string[] = [];
    for (const bt of tickets) {
        const label = bookingTicketDisplayName(bt);
        if (label !== '—') {
            names.push(label);
        }
    }

    const passengers = passengersForTripCard(allPassengers, voyage);
    const activePassengers = passengersExcludingCancelledBookings(allPassengers);
    const voyageBoatPivots = asArray(voyageInclude?.voyageBoatPivotIds);
    const voyageGuidePivots = asArray(voyageInclude?.voyageGuidePivotIds);

    const unboarded = splitUnboardedTickets(tickets, passengers);
    const activeUnboarded = splitUnboardedTickets(activeTickets, activePassengers);
    const releasedTicketIds = new Set(unboarded.released.map((ticket) => ticket.id));
    const seatedTickets = tickets.filter((ticket) => !releasedTicketIds.has(ticket.id));

    return {
        trip: row as unknown as TripWithRelationsRow,
        voyage,
        passengers,
        activePassengers,
        bookedTicketNames: names,
        bookedCount: seatedTickets.length,
        activeBookedCount: activeTickets.length - activeUnboarded.released.length,
        bookingTickets: seatedTickets.map(toBookingTicketRow),
        pendingBookingGroups: groupTicketsByBookingId(unboarded.pending.map(toBookingTicketRow)),
        releasedBookingGroups: groupTicketsByBookingId(unboarded.released.map(toBookingTicketRow)),
        activePendingBookingGroups: groupTicketsByBookingId(
            activeUnboarded.pending.map(toBookingTicketRow),
        ),
        voyageBoatPivotIds: voyageBoatPivots.map((p) => String(p.id)),
        voyageGuidePivotIds: voyageGuidePivots.map((p) => String(p.id)),
        initialBoatIds: voyageBoatPivots
            .map((p) => String(p.boat_id ?? '').trim())
            .filter((id) => id.length > 0),
        initialGuideIds: voyageGuidePivots
            .map((p) => String(p.guide_id ?? '').trim())
            .filter((id) => id.length > 0),
    };
}

/** Seats taken on each trip, as shown on its card. */
export function seatsTakenByTripId(
    rows: readonly ControlPanelTripCardQueryRow[],
    nowMs: number,
): Map<string, number> {
    return new Map(
        rows.map((row) => [
            String(row.id),
            controlPanelCardOccupiedCount(mapControlPanelTripCardRow(row, nowMs)),
        ]),
    );
}

function isLiveQueryCollectionPresent(
    col: ControlPanelQueryCollections[keyof ControlPanelQueryCollections] | null | undefined,
): boolean {
    return col != null;
}

export type TripDepartureAtRow = {
    scheduled_departure_at: string | null;
};

/**
 * All trip departure timestamps for a program (for calendar day markers).
 */
export function buildProgramTripDepartureRowsQuery(
    qb: InitialQueryBuilder,
    tripsCollection: ControlPanelQueryCollections['trips'],
    programId: string,
) {
    const pid = programId.trim();
    if (pid.length === 0) {
        return undefined;
    }

    return qb
        .from({ trip: tripsCollection })
        .where(({ trip }) => eq(trip.program_id, pid))
        .select(({ trip }) => ({
            scheduled_departure_at: trip.scheduled_departure_at,
        }));
}

export function areControlPanelQueryCollectionsReady(
    cols: Partial<ControlPanelQueryCollections>,
    programId: string,
): cols is ControlPanelQueryCollections {
    const pid = programId.trim();
    if (pid.length === 0) {
        return false;
    }
    return (
        isLiveQueryCollectionPresent(cols.trips) &&
        isLiveQueryCollectionPresent(cols.products) &&
        isLiveQueryCollectionPresent(cols.boat_types) &&
        isLiveQueryCollectionPresent(cols.water_routes) &&
        isLiveQueryCollectionPresent(cols.voyages) &&
        isLiveQueryCollectionPresent(cols.passengers) &&
        isLiveQueryCollectionPresent(cols.bookings) &&
        isLiveQueryCollectionPresent(cols.booking_tickets) &&
        isLiveQueryCollectionPresent(cols.voyage_boat) &&
        isLiveQueryCollectionPresent(cols.voyage_guide) &&
        isLiveQueryCollectionPresent(cols.check_ins)
    );
}

export type ControlPanelTripCardQueryRow = QueryResult<
    ReturnType<typeof buildControlPanelTripCardsQuery>
>;
