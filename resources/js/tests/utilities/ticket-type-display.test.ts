import { describe, expect, it } from 'vitest';
import { formatTicketTypePrice } from '../../utilities/ticket-type-display';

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
