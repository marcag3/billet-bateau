import { describe, it, expect } from 'vitest';
import { zOptionalTrimmedPhone } from '../../validation/zod-fields';

const schema = zOptionalTrimmedPhone('invalid phone');

describe('zOptionalTrimmedPhone', () => {
    it('accepts empty as null', () => {
        expect(schema.parse('')).toBeNull();
        expect(schema.parse('   ')).toBeNull();
    });

    it('accepts Canadian-style and loose international', () => {
        expect(schema.parse('(514) 555-1234')).toBe('(514) 555-1234');
        expect(schema.parse('+1 514 555-1234')).toBe('+1 514 555-1234');
        expect(schema.parse('5145551234')).toBe('5145551234');
    });

    it.each(['+33 6 12 34 56 78', '+47 22 12 34 56', '(+298) 123456', '0033 6 12 34 56 78'])(
        'accepts the international number %s',
        (phone) => {
            expect(schema.parse(phone)).toBe(phone);
        },
    );

    it.each(['123', '555-1234', '+1 514', '22 12 34 56', '+()- .', 'asdf', '514 555-1234 poste 12', '1'.repeat(41)])(
        'refuses %s with the message of the form',
        (phone) => {
            expect(schema.safeParse(phone).error?.issues[0].message).toBe('invalid phone');
        },
    );

    it('keeps a saved number that is too short, but refuses another one', () => {
        const editSchema = zOptionalTrimmedPhone('invalid phone', () => '123');

        expect(editSchema.parse('123')).toBe('123');
        expect(editSchema.parse('')).toBeNull();
        expect(() => editSchema.parse('1234')).toThrow();
    });

    it('drops the invisible marks of a pasted number', () => {
        expect(schema.parse('\u202A514\uFEFF 555-1234\u202C')).toBe('514 555-1234');
        expect(schema.parse('\u202A\u202C')).toBeNull();
        expect(schema.parse(`${'1'.repeat(40)}\u202C`)).toBe('1'.repeat(40));
        expect(schema.safeParse('\u202A514 555\u202C').success).toBe(false);
    });

    it('accepts a number pasted with typographic dashes, and saves it with ordinary ones', () => {
        expect(schema.parse('514 555\u20111234')).toBe('514 555-1234');
        expect(schema.parse('514\u2013555\u20131234')).toBe('514-555-1234');
    });

    it('keeps a saved number that is too short, with or without its marks', () => {
        const editSchema = zOptionalTrimmedPhone('invalid phone', () => '\u202A123\u202C');

        expect(editSchema.parse('\u202A123\u202C')).toBe('123');
        expect(editSchema.parse('123')).toBe('123');
    });
});
