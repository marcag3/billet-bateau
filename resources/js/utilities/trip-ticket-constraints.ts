import type { BookingTicketTypeOption, TripTicketConstraints } from '../models/public-booking/public-booking.types';
import { parseTicketSetup } from '../models/template-day-slots/template-day-slot-form';

/** With the note about the constraints, for staff only. */
export type StaffTripTicketConstraints = TripTicketConstraints & { notes: string };

/** @param ticketSetup The column of the trip, copied from the slot of the template day. */
export function parseTripTicketConstraints(ticketSetup: string | null | undefined): StaffTripTicketConstraints | null {
    const setup = parseTicketSetup(ticketSetup);

    return setup.ticketPolicy === 'defaults'
        ? null
        : {
              allowed_ticket_type_ids: setup.allowedTicketTypeIds,
              min_per_booking: setup.minPerBooking ?? 1,
              max_per_booking: setup.maxPerBooking,
              notes: setup.constraintNotes,
          };
}

/** The types that a guest can book: a type sold only with another one goes with it. */
export function offeredTicketTypes(
    ticketTypeOptions: BookingTicketTypeOption[],
    constraints: TripTicketConstraints | null | undefined,
): BookingTicketTypeOption[] {
    if (constraints == null) {
        return ticketTypeOptions;
    }
    const isAllowed = (id: string): boolean => constraints.allowed_ticket_type_ids.includes(id);

    return ticketTypeOptions.filter(
        (type) =>
            isAllowed(type.id) &&
            (type.depends_on_ticket_type_id == null ||
                type.max_per_reference_ticket == null ||
                isAllowed(type.depends_on_ticket_type_id)),
    );
}

/** What staff should know before they book outside the constraints of a trip, which they may do. */
export function ticketConstraintWarnings(input: {
    constraints: TripTicketConstraints | null;
    /** By ticket type id. */
    quantities: Record<string, number>;
    titlesById: Record<string, string>;
    t: (key: string, params?: Record<string, string>) => string;
}): string[] {
    const { constraints, quantities, titlesById, t } = input;
    const total = Object.values(quantities).reduce((sum, quantity) => sum + quantity, 0);
    if (constraints === null || total === 0) {
        return [];
    }
    const { allowed_ticket_type_ids: allowedIds, min_per_booking: min, max_per_booking: max } = constraints;

    return [
        ...Object.keys(quantities)
            .filter((id) => quantities[id] > 0 && !allowedIds.includes(id))
            .map((id) =>
                t('ticketConstraints.typeNotAllowed', { type: titlesById[id] ?? t('common.unknownTicketType') }),
            ),
        ...(total < min ? [t('ticketConstraints.belowMinimum', { min: String(min) })] : []),
        ...(max !== null && total > max ? [t('ticketConstraints.aboveMaximum', { max: String(max) })] : []),
    ];
}
