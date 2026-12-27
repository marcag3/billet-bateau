import type { BookingTicketTypeOption, BookingTripOption } from '../models/public-booking/public-booking.types';
import { parseWholeNumber } from '../validation/zod-fields';

export type PublicBookingTicketValidationResult = {
    errors: Record<string, string>;
    totalSelected: number;
    canContinue: boolean;
};

/** What the field of a ticket type holds: a text while it is not a whole number, null while it is empty. */
export type TicketQuantityEntry = number | string | null;

export function isWholeTicketQuantity(entry: unknown): boolean {
    return !Number.isNaN(parseWholeNumber(entry));
}

/** 0 for what is empty or not a whole number: it is never rounded, since nobody chose the result. */
export function normalizePublicBookingTicketQuantity(value: unknown): number {
    return parseWholeNumber(value) || 0;
}

/** What each field counts for, by ticket type id. */
export function countedTicketQuantities(entries: Record<string, TicketQuantityEntry>): Record<string, number> {
    return Object.fromEntries(
        Object.entries(entries).map(([id, entry]) => [id, normalizePublicBookingTicketQuantity(entry)]),
    );
}

/**
 * What is wrong with an entry whatever the trip, by ticket type id.
 *
 * @param input.maxQuantities Most tickets of each type, by ticket type id.
 */
export function ticketEntryErrors(input: {
    ticketTypeOptions: Pick<BookingTicketTypeOption, 'id'>[];
    ticketQuantities: Record<string, TicketQuantityEntry>;
    maxQuantities?: Record<string, number>;
    t: (key: string, params?: Record<string, string>) => string;
}): Record<string, string> {
    const { ticketTypeOptions, ticketQuantities, maxQuantities, t } = input;
    const errors: Record<string, string> = {};

    for (const { id } of ticketTypeOptions) {
        const max = maxQuantities?.[id];
        if (!isWholeTicketQuantity(ticketQuantities[id])) {
            errors[id] = t('common.wholeNumberFromZero');
        } else if (max !== undefined && normalizePublicBookingTicketQuantity(ticketQuantities[id]) > max) {
            errors[id] = t('publicBooking.maxPerType', { max: String(max) });
        }
    }

    return errors;
}

/**
 * Whether the tickets go past a maximum: their total then means nothing, and may be absurd.
 *
 * @param input.freeSeats Seats free on the trip, or null without a known capacity.
 */
export function hasTooManyTickets(input: {
    ticketTypeOptions: Pick<BookingTicketTypeOption, 'id' | 'max_per_purchase'>[];
    ticketQuantities: Record<string, TicketQuantityEntry>;
    freeSeats: number | null;
    maxPerBooking?: number | null;
}): boolean {
    const { ticketTypeOptions, ticketQuantities, freeSeats, maxPerBooking } = input;
    const chosen = ticketTypeOptions.map(({ id, max_per_purchase: max }) => ({
        max,
        quantity: normalizePublicBookingTicketQuantity(ticketQuantities[id]),
    }));
    const total = chosen.reduce((sum, { quantity }) => sum + quantity, 0);

    return (
        total > Math.min(freeSeats ?? Infinity, maxPerBooking ?? Infinity) ||
        chosen.some(({ max, quantity }) => quantity > (max ?? Infinity))
    );
}

export function validatePublicBookingTickets(input: {
    ticketTypeOptions: BookingTicketTypeOption[];
    ticketQuantities: Record<string, TicketQuantityEntry>;
    selectedTrip:
        | (Pick<BookingTripOption, 'remaining_capacity'> & Partial<Pick<BookingTripOption, 'ticket_constraints'>>)
        | undefined;
    t: (key: string, params?: Record<string, string>) => string;
}): PublicBookingTicketValidationResult {
    const { ticketTypeOptions, ticketQuantities, selectedTrip, t } = input;
    const errors = ticketEntryErrors(input);
    const firstTicketTypeId = ticketTypeOptions.length > 0 ? String(ticketTypeOptions[0].id) : null;
    let anySelected = false;
    let totalSelected = 0;

    const quantityByTicketTypeId = new Map<string, number>();
    const ticketTypeById = new Map<string, BookingTicketTypeOption>();

    for (const ticketTypeOption of ticketTypeOptions) {
        const ticketTypeId = String(ticketTypeOption.id);
        ticketTypeById.set(ticketTypeId, ticketTypeOption);
        const quantity = normalizePublicBookingTicketQuantity(ticketQuantities[ticketTypeId]);
        quantityByTicketTypeId.set(ticketTypeId, quantity);
        totalSelected += quantity;
    }

    if (Object.keys(errors).length > 0) {
        return {
            errors,
            totalSelected,
            canContinue: false,
        };
    }

    for (const ticketTypeOption of ticketTypeOptions) {
        const ticketTypeId = String(ticketTypeOption.id);
        const quantity = quantityByTicketTypeId.get(ticketTypeId) ?? 0;

        if (quantity <= 0) {
            continue;
        }

        anySelected = true;

        if (quantity < ticketTypeOption.min_per_purchase) {
            errors[ticketTypeId] = t('publicBooking.minPerType', { min: String(ticketTypeOption.min_per_purchase) });
            return {
                errors,
                totalSelected,
                canContinue: false,
            };
        }

        if (ticketTypeOption.max_per_purchase !== null && quantity > ticketTypeOption.max_per_purchase) {
            errors[ticketTypeId] = t('publicBooking.maxPerType', { max: String(ticketTypeOption.max_per_purchase) });
            return {
                errors,
                totalSelected,
                canContinue: false,
            };
        }
    }

    if (!anySelected) {
        if (firstTicketTypeId !== null) {
            errors[firstTicketTypeId] = t('publicBooking.selectAtLeastOneTicket');
        }

        return {
            errors,
            totalSelected,
            canContinue: false,
        };
    }

    for (const ticketTypeOption of ticketTypeOptions) {
        const dependsOnTicketTypeId = ticketTypeOption.depends_on_ticket_type_id;
        const maxPerReferenceTicket = ticketTypeOption.max_per_reference_ticket;

        if (dependsOnTicketTypeId === null || maxPerReferenceTicket === null) {
            continue;
        }

        const dependentTicketTypeId = String(ticketTypeOption.id);
        const dependentQuantity = quantityByTicketTypeId.get(dependentTicketTypeId) ?? 0;

        if (dependentQuantity <= 0) {
            continue;
        }

        const referenceTicketType = ticketTypeById.get(String(dependsOnTicketTypeId));
        const referenceQuantity = quantityByTicketTypeId.get(String(dependsOnTicketTypeId)) ?? 0;
        const referenceTitle = referenceTicketType?.title ?? t('common.unknownTicketType');

        if (referenceQuantity <= 0) {
            errors[dependentTicketTypeId] = t('publicBooking.dependencyRequiresReference', {
                reference: referenceTitle,
                dependent: ticketTypeOption.title,
            });
            return {
                errors,
                totalSelected,
                canContinue: false,
            };
        }

        const allowedDependentQuantity = referenceQuantity * maxPerReferenceTicket;

        if (dependentQuantity > allowedDependentQuantity) {
            errors[dependentTicketTypeId] = t('publicBooking.dependencyExceedsMax', {
                max: String(maxPerReferenceTicket),
                dependent: ticketTypeOption.title,
                reference: referenceTitle,
            });
            return {
                errors,
                totalSelected,
                canContinue: false,
            };
        }
    }

    if (selectedTrip === undefined) {
        return {
            errors,
            totalSelected,
            canContinue: false,
        };
    }

    const constraints = selectedTrip.ticket_constraints ?? null;
    const limitMessage =
        constraints === null
            ? ''
            : totalSelected < constraints.min_per_booking
              ? t('publicBooking.minPerBooking', { min: String(constraints.min_per_booking) })
              : constraints.max_per_booking !== null && totalSelected > constraints.max_per_booking
                ? t('publicBooking.maxPerBooking', { max: String(constraints.max_per_booking) })
                : '';

    const chosenTypeId = [...quantityByTicketTypeId.keys()].find((id) => quantityByTicketTypeId.get(id) !== 0);

    if (limitMessage !== '') {
        return {
            errors: chosenTypeId === undefined ? {} : { [chosenTypeId]: limitMessage },
            totalSelected,
            canContinue: false,
        };
    }

    if (totalSelected > selectedTrip.remaining_capacity) {
        if (chosenTypeId !== undefined) {
            errors[chosenTypeId] = t('publicBooking.totalExceedsTrip');
        }

        return {
            errors,
            totalSelected,
            canContinue: false,
        };
    }

    return {
        errors,
        totalSelected,
        canContinue: true,
    };
}

/**
 * Staff may sell outside the minimum of a type and outside its link with another type, as the server allows.
 *
 * @param input.freeSeats Seats free on the trip, or null without a known capacity.
 */
export function validateWalkInBookingTickets(input: {
    ticketTypeOptions: BookingTicketTypeOption[];
    ticketQuantities: Record<string, TicketQuantityEntry>;
    freeSeats: number | null;
    t: (key: string, params?: Record<string, string>) => string;
}): PublicBookingTicketValidationResult {
    const { ticketTypeOptions, ticketQuantities, freeSeats, t } = input;
    const errors = ticketEntryErrors(input);
    const hasEntryErrors = Object.keys(errors).length > 0;
    let firstSelectedTypeId: string | null = null;
    let totalSelected = 0;

    for (const { id, max_per_purchase: max } of ticketTypeOptions) {
        const quantity = normalizePublicBookingTicketQuantity(ticketQuantities[id]);
        totalSelected += quantity;
        if (quantity > 0) {
            firstSelectedTypeId ??= id;
        }
        if (max !== null && quantity > max) {
            errors[id] = t('publicBooking.maxPerType', { max: String(max) });
        }
    }

    if (hasEntryErrors) {
        return { errors, totalSelected, canContinue: false };
    }

    if (firstSelectedTypeId === null) {
        if (ticketTypeOptions.length > 0) {
            errors[ticketTypeOptions[0].id] = t('publicBooking.selectAtLeastOneTicket');
        }
    } else if (freeSeats !== null && totalSelected > freeSeats) {
        errors[firstSelectedTypeId] = t('programsControl.notEnoughSeats');
    }

    return {
        errors,
        totalSelected,
        canContinue: totalSelected > 0 && Object.keys(errors).length === 0,
    };
}

/**
 * One ticket of the first type that a guest can take alone, or its minimum. Nothing if no type fits in the
 * free seats.
 *
 * @param freeSeats Seats free on the trip, or null without a known capacity.
 */
export function defaultTicketQuantities(
    ticketTypeOptions: BookingTicketTypeOption[],
    freeSeats: number | null,
): Record<string, number> {
    const smallestPurchase = (type: BookingTicketTypeOption): number => Math.max(1, type.min_per_purchase);
    const defaultType = ticketTypeOptions.find(
        (type) =>
            !dependsOnAnotherType(type) &&
            smallestPurchase(type) <= Math.min(type.max_per_purchase ?? Infinity, freeSeats ?? Infinity),
    );

    return Object.fromEntries(
        ticketTypeOptions.map((type) => [type.id, type === defaultType ? smallestPurchase(type) : 0]),
    );
}

/**
 * Why no ticket of a type can be added, by ticket type id. The free seats are checked apart: they block every type.
 *
 * @param input.appliesDependencies False for staff, who may sell a type without the one it depends on.
 */
export function ticketTypeMaximumReasons(input: {
    ticketTypeOptions: BookingTicketTypeOption[];
    ticketQuantities: Record<string, TicketQuantityEntry>;
    appliesDependencies: boolean;
    t: (key: string, params?: Record<string, string>) => string;
}): Record<string, string> {
    const { ticketTypeOptions, ticketQuantities, appliesDependencies, t } = input;
    const reasons: Record<string, string> = {};

    for (const type of ticketTypeOptions) {
        const quantity = normalizePublicBookingTicketQuantity(ticketQuantities[type.id]);

        if (type.max_per_purchase !== null && quantity >= type.max_per_purchase) {
            reasons[type.id] = t('publicBooking.maxPerType', { max: String(type.max_per_purchase) });
            continue;
        }

        const reference = ticketTypeOptions.find(({ id }) => id === type.depends_on_ticket_type_id);
        // Two types that depend on each other would block one another.
        if (
            !appliesDependencies ||
            type.max_per_reference_ticket === null ||
            reference === undefined ||
            reference.depends_on_ticket_type_id === type.id
        ) {
            continue;
        }

        // Without a reference ticket yet, the validation says which one to add: the order stays free.
        const referenceQuantity = normalizePublicBookingTicketQuantity(ticketQuantities[reference.id]);
        if (referenceQuantity > 0 && quantity >= referenceQuantity * type.max_per_reference_ticket) {
            reasons[type.id] = t('publicBooking.dependencyExceedsMax', {
                max: String(type.max_per_reference_ticket),
                dependent: type.title,
                reference: reference.title,
            });
        }
    }

    return reasons;
}

function dependsOnAnotherType(type: BookingTicketTypeOption): boolean {
    return type.depends_on_ticket_type_id !== null && type.max_per_reference_ticket !== null;
}
