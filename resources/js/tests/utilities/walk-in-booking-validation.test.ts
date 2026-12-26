import { describe, expect, it } from 'vitest';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import {
    defaultTicketQuantities,
    ticketTypeMaximumReasons,
    validateWalkInBookingTickets,
} from '../../utilities/public-booking-validation';

const ticketTypes: BookingTicketTypeOption[] = [
    {
        id: 'adult',
        title: 'Adult',
        price_cents: 2500,
        is_pay_what_you_can: false,
        min_per_purchase: 2,
        max_per_purchase: 5,
        depends_on_ticket_type_id: null,
        max_per_reference_ticket: null,
    },
    {
        id: 'child',
        title: 'Child',
        price_cents: 1000,
        is_pay_what_you_can: false,
        min_per_purchase: 1,
        max_per_purchase: null,
        depends_on_ticket_type_id: 'adult',
        max_per_reference_ticket: 2,
    },
];

function t(key: string, params?: Record<string, string>): string {
    if (params === undefined) {
        return key;
    }

    return `${key}:${JSON.stringify(params)}`;
}

describe('validateWalkInBookingTickets', () => {
    it('blocks continue when no ticket is selected', () => {
        const result = validateWalkInBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 0,
                child: 0,
            },
            freeSeats: 10,
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({
            adult: 'publicBooking.selectAtLeastOneTicket',
        });
    });

    it('blocks continue when total selected exceeds trip capacity', () => {
        const result = validateWalkInBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 2,
                child: 1,
            },
            freeSeats: 2,
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({
            adult: 'programsControl.notEnoughSeats',
        });
    });

    it('allows continue for valid multi-type selection', () => {
        const result = validateWalkInBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 2,
                child: 1,
            },
            freeSeats: 5,
            t,
        });

        expect(result.canContinue).toBe(true);
        expect(result.errors).toEqual({});
        expect(result.totalSelected).toBe(3);
    });

    it('allows selection that would fail public min and ratio rules', () => {
        const result = validateWalkInBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 1,
                child: 3,
            },
            freeSeats: 10,
            t,
        });

        expect(result.canContinue).toBe(true);
        expect(result.errors).toEqual({});
        expect(result.totalSelected).toBe(4);
    });

    it('reports every type over its maximum', () => {
        const { errors, canContinue } = validateWalkInBookingTickets({
            ticketTypeOptions: ticketTypes.map((type) => ({ ...type, max_per_purchase: 1 })),
            ticketQuantities: { adult: 2, child: 3 },
            freeSeats: null,
            t,
        });

        expect(canContinue).toBe(false);
        expect(Object.keys(errors)).toEqual(['adult', 'child']);
    });
});

describe('defaultTicketQuantities', () => {
    const [adult, child] = ticketTypes;
    const senior = { ...adult, id: 'senior', min_per_purchase: 0 };

    it('takes the minimum of the first type that a guest can take alone', () => {
        expect(defaultTicketQuantities([child, adult, senior], null)).toEqual({ child: 0, adult: 2, senior: 0 });
        expect(defaultTicketQuantities([senior, adult], 10)).toEqual({ senior: 1, adult: 0 });
    });

    it('skips a type that does not fit in the free seats or that is not sold', () => {
        expect(defaultTicketQuantities([adult, senior], 1)).toEqual({ adult: 0, senior: 1 });
        expect(defaultTicketQuantities([{ ...senior, max_per_purchase: 0 }], 10)).toEqual({ senior: 0 });
        expect(defaultTicketQuantities([senior], 0)).toEqual({ senior: 0 });
    });
});

describe('ticketTypeMaximumReasons', () => {
    const [adult, child] = ticketTypes;

    function blockedTypes(
        quantities: Record<string, number>,
        appliesDependencies = true,
        ticketTypeOptions = ticketTypes,
    ): string[] {
        return Object.keys(
            ticketTypeMaximumReasons({ ticketTypeOptions, ticketQuantities: quantities, appliesDependencies, t }),
        );
    }

    it('limits a type by its own maximum and by the type it depends on', () => {
        expect(blockedTypes({ adult: 5, child: 1 })).toEqual(['adult']);
        expect(blockedTypes({ adult: 1, child: 2 })).toEqual(['child']);
        expect(blockedTypes({ adult: 1, child: 2 }, false)).toEqual([]);
    });

    it('lets the guest start with the dependent type, or with two types that need each other', () => {
        expect(blockedTypes({ adult: 0, child: 3 })).toEqual([]);
        const linkedAdult = { ...adult, depends_on_ticket_type_id: 'child', max_per_reference_ticket: 1 };
        expect(blockedTypes({ adult: 1, child: 2 }, true, [linkedAdult, child])).toEqual([]);
    });
});
