import { describe, expect, it } from 'vitest';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import {
    offeredTicketTypes,
    parseTripTicketConstraints,
    ticketConstraintWarnings,
} from '../../utilities/trip-ticket-constraints';

const t = (key: string, params?: Record<string, string>) =>
    params === undefined ? key : `${key}:${Object.values(params).join(',')}`;

function ticketType(id: string, dependsOn: string | null = null): BookingTicketTypeOption {
    return {
        id,
        title: id,
        price_cents: 0,
        is_pay_what_you_can: false,
        min_per_purchase: 0,
        max_per_purchase: null,
        depends_on_ticket_type_id: dependsOn,
        max_per_reference_ticket: dependsOn === null ? null : 1,
    };
}

describe('parseTripTicketConstraints', () => {
    it('reads the constraints and the note of a trip', () => {
        const setup = {
            policy: 'custom',
            allowed_ticket_type_ids: ['adult'],
            min_per_booking: 2,
            max_per_booking: null,
            notes: 'School groups',
        };

        expect(parseTripTicketConstraints(JSON.stringify(setup))).toEqual({
            allowed_ticket_type_ids: ['adult'],
            min_per_booking: 2,
            max_per_booking: null,
            notes: 'School groups',
        });
    });

    it.each([null, undefined, '{"policy":"defaults"}', 'not json'])('finds no constraint in %s', (raw) => {
        expect(parseTripTicketConstraints(raw)).toBeNull();
    });
});

describe('offeredTicketTypes', () => {
    const types = [ticketType('adult'), ticketType('child', 'adult'), ticketType('student')];
    const offeredIds = (allowed: string[]) =>
        offeredTicketTypes(types, {
            allowed_ticket_type_ids: allowed,
            min_per_booking: 1,
            max_per_booking: null,
        }).map(({ id }) => id);

    it('offers every type on a trip without constraints', () => {
        expect(offeredTicketTypes(types, null)).toEqual(types);
    });

    it('leaves out the types that are not allowed, and ignores those deleted since', () => {
        expect(offeredIds(['adult', 'student', 'deleted'])).toEqual(['adult', 'student']);
        expect(offeredIds(['deleted'])).toEqual([]);
    });

    it('leaves out a type sold only with another one that is not allowed', () => {
        expect(offeredIds(['child', 'student'])).toEqual(['student']);
    });
});

describe('ticketConstraintWarnings', () => {
    const constraints = {
        allowed_ticket_type_ids: ['adult', 'student'],
        min_per_booking: 2,
        max_per_booking: 3,
        notes: '',
    };
    const warnings = (quantities: Record<string, number>) =>
        ticketConstraintWarnings({ constraints, quantities, titlesById: { child: 'Child' }, t });

    it('says nothing about a booking within the limits, or without tickets yet', () => {
        expect(warnings({ adult: 1, student: 1, child: 0 })).toEqual([]);
        expect(warnings({ adult: 3 })).toEqual([]);
        expect(warnings({ adult: 0 })).toEqual([]);
        expect(ticketConstraintWarnings({ constraints: null, quantities: { child: 9 }, titlesById: {}, t })).toEqual([]);
    });

    it('names every constraint that the booking breaks', () => {
        expect(warnings({ adult: 1 })).toEqual(['ticketConstraints.belowMinimum:2']);
        expect(warnings({ adult: 3, child: 1 })).toEqual([
            'ticketConstraints.typeNotAllowed:Child',
            'ticketConstraints.aboveMaximum:3',
        ]);
        expect(warnings({ adult: 2, deleted: 1 })).toEqual([
            'ticketConstraints.typeNotAllowed:common.unknownTicketType',
        ]);
    });
});
