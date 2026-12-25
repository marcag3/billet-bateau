import { normalizePublicBookingTicketQuantity } from './public-booking-validation';

/** Every price is in Canadian dollars: programs have no currency of their own. */
const CURRENCY = 'CAD';

/** « 25,00 $ » or "$25.00". */
function formatPriceCents(cents: number, locale: string): string {
    return new Intl.NumberFormat(locale.startsWith('fr') ? 'fr-CA' : 'en-CA', {
        style: 'currency',
        currency: CURRENCY,
    }).format(cents / 100);
}

export type PricedTicketType = { price_cents: number | null; is_pay_what_you_can: boolean | null };

export function formatTicketTypePrice(
    ticketType: PricedTicketType,
    locale: string,
    t: (key: string) => string,
): string {
    if (ticketType.is_pay_what_you_can) {
        return t('ticketPrice.payWhatYouCan');
    }
    if (ticketType.price_cents == null) {
        return t('ticketPrice.unknown');
    }
    if (ticketType.price_cents === 0) {
        return t('ticketPrice.free');
    }
    return formatPriceCents(ticketType.price_cents, locale);
}

/** « 2 × Adulte, 1 × Enfant », empty when none is chosen. */
export function formatTicketSummary(
    ticketTypes: readonly { id: string; title: string }[],
    quantities: Readonly<Record<string, number>>,
): string {
    return ticketTypes
        .map(({ id, title }) => ({ title, quantity: normalizePublicBookingTicketQuantity(quantities[id]) }))
        .filter(({ quantity }) => quantity > 0)
        .map(({ title, quantity }) => `${quantity} × ${title}`)
        .join(', ');
}

/** What tickets cost together. The server gives it for a booking, at the prices of the day it was made. */
export type BookingTotal = {
    /** Of the tickets that have a set price. */
    price_cents: number;
    has_pay_what_you_can: boolean;
    /** Staff set no price for some of the tickets. */
    has_unlisted_price: boolean;
};

/**
 * What the chosen tickets cost together, at the prices of today. Null when none is chosen.
 *
 * @param quantities By ticket type id.
 */
export function totalOfChosenTickets(
    ticketTypes: readonly (PricedTicketType & { id: string })[],
    quantities: Readonly<Record<string, number>>,
): BookingTotal | null {
    const chosen = ticketTypes
        .map((type) => ({ type, quantity: normalizePublicBookingTicketQuantity(quantities[type.id]) }))
        .filter(({ quantity }) => quantity > 0);
    if (chosen.length === 0) {
        return null;
    }
    const withoutOpenPrice = chosen.filter(({ type }) => !type.is_pay_what_you_can);

    return {
        price_cents: withoutOpenPrice.reduce((sum, { type, quantity }) => sum + (type.price_cents ?? 0) * quantity, 0),
        has_pay_what_you_can: withoutOpenPrice.length < chosen.length,
        has_unlisted_price: withoutOpenPrice.some(({ type }) => type.price_cents === null),
    };
}

/** Whether a ticket has a price, or one that is still open. */
export function isPaymentDue(total: BookingTotal): boolean {
    return total.price_cents > 0 || total.has_pay_what_you_can || total.has_unlisted_price;
}

/**
 * « 50,00 $ », « Gratuit », or « 25,00 $ + prix libre » when nobody set the price of some tickets. The emails use the
 * same words: see `BookingMailFormatter::totalLines()`.
 */
export function formatBookingTotal(total: BookingTotal, locale: string, t: (key: string) => string): string {
    if (!isPaymentDue(total)) {
        return t('ticketPrice.free');
    }
    return [
        ...(total.price_cents > 0 ? [formatPriceCents(total.price_cents, locale)] : []),
        ...(total.has_pay_what_you_can ? [t('ticketPrice.payWhatYouCan')] : []),
        ...(total.has_unlisted_price ? [t('ticketPrice.unknown')] : []),
    ]
        .map((part, index) => (index === 0 ? part : part.charAt(0).toLowerCase() + part.slice(1)))
        .join(' + ');
}

/**
 * The total of the chosen tickets, or « 0,00 $ » when none is chosen.
 *
 * @param quantities By ticket type id.
 */
export function formatTicketTotal(
    ticketTypes: readonly (PricedTicketType & { id: string })[],
    quantities: Readonly<Record<string, number>>,
    locale: string,
    t: (key: string) => string,
): string {
    const total = totalOfChosenTickets(ticketTypes, quantities);

    return total === null ? formatPriceCents(0, locale) : formatBookingTotal(total, locale, t);
}
