import { describe, expect, it } from 'vitest';
import { formatTicketTotal, formatTicketTypePrice } from '../../utilities/ticket-type-display';

const t = (key: string): string => key;

describe('formatTicketTypePrice', () => {
    it.each([
        [2500, 'fr', '25,00 $'],
        [2500, 'en', '$25.00'],
        [0, 'fr', 'ticketPrice.free'],
        [null, 'fr', 'ticketPrice.unknown'],
    ])('shows %s cents in %s', (price_cents, locale, expected) => {
        const text = formatTicketTypePrice({ price_cents, is_pay_what_you_can: false }, locale, t);

        expect(text.replace(/\s/g, ' ')).toBe(expected);
    });

    it('does not show the price of a type where guests choose it', () => {
        expect(formatTicketTypePrice({ price_cents: 2500, is_pay_what_you_can: true }, 'fr', t)).toBe(
            'ticketPrice.payWhatYouCan',
        );
    });
});

describe('formatTicketTotal', () => {
    const ticketTypes = [
        { id: 'adult', price_cents: 2500, is_pay_what_you_can: false },
        { id: 'senior', price_cents: 1250, is_pay_what_you_can: false },
        { id: 'child', price_cents: 0, is_pay_what_you_can: false },
        { id: 'open', price_cents: 900, is_pay_what_you_can: true },
        { id: 'unlisted', price_cents: null, is_pay_what_you_can: false },
    ];
    const messages: Record<string, string> = {
        'ticketPrice.free': 'Gratuit',
        'ticketPrice.payWhatYouCan': 'Prix libre',
        'ticketPrice.unknown': 'Prix non indiqué',
    };

    it.each([
        [{}, '0,00 $'],
        [{ adult: 2, senior: 1 }, '62,50 $'],
        [{ child: 2 }, 'Gratuit'],
        [{ adult: 1, child: 3 }, '25,00 $'],
        [{ open: 2 }, 'Prix libre'],
        [{ child: 1, unlisted: 1 }, 'Prix non indiqué'],
        [{ adult: 1, open: 1, unlisted: 1 }, '25,00 $ + prix libre + prix non indiqué'],
    ])('claims only the amounts that are set for %o', (quantities, expected) => {
        const text = formatTicketTotal(ticketTypes, quantities, 'fr', (key) => messages[key]);

        expect(text.replace(/\s/g, ' ')).toBe(expected);
    });
});
