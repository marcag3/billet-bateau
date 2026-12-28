import { describe, expect, it } from 'vitest';
import { formatPriceInput, parsePriceInput } from '../../utilities/price-input';

describe('parsePriceInput', () => {
    it.each([
        ['12,50', 1250],
        ['12.50', 1250],
        ['12', 1200],
        ['12,5', 1250],
        ['19.99', 1999],
        ['1.15', 115],
        [',50', 50],
        ['0', 0],
        [' 12,50 $ ', 1250],
        ['$12.50', 1250],
        ['1 250,00 $', 125000],
        ['1\u00a0250,00\u00a0$', 125000],
        ['\u202a12,50\u202c', 1250],
        ['1\u202f250,00', 125000],
        ['100000,00', 10000000],
    ])('reads « %s » as %s cents', (text, cents) => {
        expect(parsePriceInput(text)).toBe(cents);
    });

    it.each(['', '   '])('reads « %s » as no price', (text) => {
        expect(parsePriceInput(text)).toBeNull();
    });

    it.each([
        'abc',
        '12a',
        '-5',
        '12,505',
        '1,250',
        '1,250.00',
        '1.2.3',
        '12,',
        ',',
        '$',
        '$12$',
        '12 50',
        '1e3',
    ])('refuses « %s »', (text) => {
        expect(parsePriceInput(text)).toBeUndefined();
    });
});

describe('formatPriceInput', () => {
    it.each([
        [1250, 'fr', '12,50'],
        [1250, 'en', '12.50'],
        [1999, 'en', '19.99'],
        [125000, 'fr', '1250,00'],
        [5, 'fr', '0,05'],
        [0, 'fr', '0,00'],
        [null, 'fr', ''],
    ])('shows %s cents in %s as « %s »', (cents, locale, text) => {
        expect(formatPriceInput(cents, locale)).toBe(text);
    });
});
