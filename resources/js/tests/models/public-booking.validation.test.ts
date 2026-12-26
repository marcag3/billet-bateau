import { describe, it, expect } from 'vitest';
import { createPublicBookingContactZodSchema } from '../../models/public-booking/public-booking.validation';

const t = (key: string): string => key;

describe('public booking contact validation', () => {
    it('requires a two-letter country code', () => {
        const schema = createPublicBookingContactZodSchema(t);

        expect(() =>
            schema.parse({
                contact_name: 'Alex',
                contact_email: 'alex@example.com',
                country: '',
            }),
        ).toThrow();

        expect(
            schema.parse({
                contact_name: 'Alex',
                contact_email: 'alex@example.com',
                country: 'CA',
            }),
        ).toMatchObject({
            country: 'CA',
            contact_phone: null,
        });

        expect(
            schema.parse({
                contact_name: 'Alex',
                contact_email: 'alex@example.com',
                country: 'ca',
            }),
        ).toMatchObject({
            country: 'CA',
        });
    });

    it('accepts optional phone and rejects invalid phone', () => {
        const schema = createPublicBookingContactZodSchema(t);

        expect(
            schema.parse({
                contact_name: 'Alex',
                contact_email: 'alex@example.com',
                contact_phone: '(514) 555-1234',
                country: 'CA',
            }),
        ).toMatchObject({
            contact_phone: '(514) 555-1234',
        });

        expect(() =>
            schema.parse({
                contact_name: 'Alex',
                contact_email: 'alex@example.com',
                contact_phone: 'asdf',
                country: 'CA',
            }),
        ).toThrow();
    });

    it.each([
        ["O'Brien", null],
        ['Dr. A. Côté', null],
        ['J.R. Smith', null],
        ['St.Pierre', null],
        ['M.Comeau', null],
        ['é'.repeat(80), null],
        ['é'.repeat(81), 'publicBooking.contactNameTooLong'],
        ['Alex https://example.org', 'publicBooking.contactNameWebAddress'],
        ['Alex www.example.org', 'publicBooking.contactNameWebAddress'],
        ['Alex example.com', 'publicBooking.contactNameWebAddress'],
        ['Alex example.museum/a', 'publicBooking.contactNameWebAddress'],
        ['Alex EXAMPLE。COM', 'publicBooking.contactNameWebAddress'],
        ['alex@example.org', 'publicBooking.contactNameWebAddress'],
    ])('checks the name %s', (contact_name, message) => {
        const result = createPublicBookingContactZodSchema(t).safeParse({
            contact_name,
            contact_email: 'alex@example.com',
            country: 'CA',
        });

        expect(result.error?.issues.map((issue) => issue.message) ?? []).toEqual(message === null ? [] : [message]);
    });
});
