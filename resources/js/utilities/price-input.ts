/** The largest price that the INTEGER column of PostgreSQL holds. */
const MAX_PRICE_CENTS = 2_147_483_647;

/** Dollars, with spaces between the thousands or none, then up to two decimals after a comma or a point. */
const PRICE_PATTERN = /^(\d{1,3}(?: \d{3})+|\d*)(?:[.,](\d{1,2}))?$/;

/**
 * Reads a price typed in dollars, in cents: null when the text is empty, undefined when it is not a price.
 */
export function parsePriceInput(text: string): number | null | undefined {
    const typed = text.replace(/\s/g, ' ').trim();
    if (typed === '') {
        return null;
    }
    const [, dollars = '', decimals = ''] = typed.replace(/^\$|\$$/, '').trim().match(PRICE_PATTERN) ?? [];
    if (dollars === '' && decimals === '') {
        return undefined;
    }
    const cents = Number(dollars.replaceAll(' ', '') + decimals.padEnd(2, '0'));
    return cents <= MAX_PRICE_CENTS ? cents : undefined;
}

/** The text of a price field: « 12,50 » in French, "12.50" in English, empty without a price. */
export function formatPriceInput(cents: number | null, locale: string): string {
    if (cents === null) {
        return '';
    }
    const dollars = (cents / 100).toFixed(2);
    return locale.startsWith('fr') ? dollars.replace('.', ',') : dollars;
}
