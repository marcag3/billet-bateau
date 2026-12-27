import { describe, expect, it } from 'vitest';
import type { BookingTicketTypeOption, BookingTripOption } from '../../models/public-booking/public-booking.types';
import { hasTooManyTickets, validatePublicBookingTickets } from '../../utilities/public-booking-validation';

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

const trip: BookingTripOption = {
    id: 'trip-1',
    scheduled_departure_at: '2026-01-01T10:00:00Z',
    capacity: 10,
    remaining_capacity: 4,
    product_id: 'product-1',
    product_name: 'Tour',
    product_description: null,
    product_banner_url: null,
    boat_type_banner_url: null,
    water_route_name: null,
    water_route_duration_minutes: null,
    ticket_constraints: null,
};

function t(key: string, params?: Record<string, string>): string {
    if (params === undefined) {
        return key;
    }

    return `${key}:${JSON.stringify(params)}`;
}

describe('validatePublicBookingTickets', () => {
    it('blocks continue when no ticket is selected', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 0,
                child: 0,
            },
            selectedTrip: trip,
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({
            adult: 'publicBooking.selectAtLeastOneTicket',
        });
    });

    it('blocks continue when selected quantity is below min per purchase', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 1,
                child: 0,
            },
            selectedTrip: trip,
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({
            adult: 'publicBooking.minPerType:{"min":"2"}',
        });
    });

    it('blocks continue when selected quantity exceeds max per purchase', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 6,
                child: 0,
            },
            selectedTrip: trip,
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({
            adult: 'publicBooking.maxPerType:{"max":"5"}',
        });
    });

    it('blocks continue when total selected tickets exceed remaining capacity', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 2,
                child: 3,
            },
            selectedTrip: trip,
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({
            adult: 'publicBooking.totalExceedsTrip',
        });
    });

    it('says that there are not enough seats next to a type that was chosen', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes.map((type) => ({ ...type, depends_on_ticket_type_id: null })),
            ticketQuantities: { adult: 0, child: 1 },
            selectedTrip: { ...trip, remaining_capacity: 0 },
            t,
        });

        expect(result.errors).toEqual({ child: 'publicBooking.totalExceedsTrip' });
    });

    it('never shows the id of a reference ticket type that is missing', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes.filter(({ id }) => id !== 'adult'),
            ticketQuantities: { child: 1 },
            selectedTrip: trip,
            t,
        });

        expect(result.errors).toEqual({
            child: 'publicBooking.dependencyRequiresReference:{"reference":"common.unknownTicketType","dependent":"Child"}',
        });
    });

    it('allows continue when constraints are met', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 2,
                child: 1,
            },
            selectedTrip: trip,
            t,
        });

        expect(result.canContinue).toBe(true);
        expect(result.errors).toEqual({});
    });

    it('blocks continue when no trip is selected', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 2,
                child: 0,
            },
            selectedTrip: undefined,
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({});
    });

    it('blocks continue when dependent tickets are selected without reference tickets', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 0,
                child: 1,
            },
            selectedTrip: trip,
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({
            child: 'publicBooking.dependencyRequiresReference:{"reference":"Adult","dependent":"Child"}',
        });
    });

    it('blocks continue when dependent tickets exceed max per reference ticket', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 2,
                child: 5,
            },
            selectedTrip: {
                ...trip,
                remaining_capacity: 10,
            },
            t,
        });

        expect(result.canContinue).toBe(false);
        expect(result.errors).toEqual({
            child: 'publicBooking.dependencyExceedsMax:{"max":"2","dependent":"Child","reference":"Adult"}',
        });
    });

    it('allows continue when dependent tickets are within max per reference ticket', () => {
        const result = validatePublicBookingTickets({
            ticketTypeOptions: ticketTypes,
            ticketQuantities: {
                adult: 2,
                child: 4,
            },
            selectedTrip: {
                ...trip,
                remaining_capacity: 10,
            },
            t,
        });

        expect(result.canContinue).toBe(true);
        expect(result.errors).toEqual({});
    });
});

describe('validatePublicBookingTickets on a trip with constraints', () => {
    const [adult] = ticketTypes;
    const student = { ...adult, id: 'student', title: 'Student', min_per_purchase: 0 };
    const validate = (ticketQuantities: Record<string, number>) =>
        validatePublicBookingTickets({
            ticketTypeOptions: [adult, student],
            ticketQuantities,
            selectedTrip: {
                remaining_capacity: 10,
                ticket_constraints: { allowed_ticket_type_ids: ['adult', 'student'], min_per_booking: 3, max_per_booking: 4 },
            },
            t,
        });

    it('counts all the types together', () => {
        expect(validate({ adult: 2, student: 1 }).canContinue).toBe(true);
        expect(validate({ adult: 2, student: 2 }).canContinue).toBe(true);
    });

    it('blocks a booking outside the limits, next to a type that was chosen', () => {
        expect(validate({ adult: 0, student: 2 })).toMatchObject({
            canContinue: false,
            errors: { student: 'publicBooking.minPerBooking:{"min":"3"}' },
        });
        expect(validate({ adult: 2, student: 3 })).toMatchObject({
            canContinue: false,
            errors: { adult: 'publicBooking.maxPerBooking:{"max":"4"}' },
        });
    });
});

describe('hasTooManyTickets', () => {
    it.each([
        { name: 'as many as there are seats', adult: 3, child: 3, isTooMany: false },
        { name: 'more than the seats', adult: 3, child: 4, isTooMany: true },
        { name: 'more than the maximum of a type', adult: 6, child: 0, isTooMany: true },
        { name: 'more than a booking takes', adult: 3, child: 2, maxPerBooking: 4, isTooMany: true },
        { name: 'fewer than the minimum of a type', adult: 1, child: 0, isTooMany: false },
        { name: 'a text', adult: '2,5', child: 1, isTooMany: false },
        { name: 'unknown seats', adult: 0, child: 500, freeSeats: null, isTooMany: false },
    ])('says $isTooMany for $name', ({ adult, child, freeSeats = 6, maxPerBooking, isTooMany }) => {
        expect(
            hasTooManyTickets({ ticketTypeOptions: ticketTypes, ticketQuantities: { adult, child }, freeSeats, maxPerBooking }),
        ).toBe(isTooMany);
    });
});
