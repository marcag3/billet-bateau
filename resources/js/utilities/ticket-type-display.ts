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

/** Whether a chosen ticket has a price, or one that is still open. */
export function isPaymentDue(
    ticketTypes: readonly (PricedTicketType & { id: string })[],
    quantities: Readonly<Record<string, number>>,
): boolean {
    return ticketTypes.some(
        (type) =>
            normalizePublicBookingTicketQuantity(quantities[type.id]) > 0 &&
            (type.is_pay_what_you_can === true || type.price_cents !== 0),
    );
}

/**
 * What the chosen tickets cost together: « 50,00 $ », « Gratuit », or « 25,00 $ + prix libre » when nobody set the
 * price of some of them.
 *
 * @param quantities By ticket type id.
 */
export function formatTicketTotal(
    ticketTypes: readonly (PricedTicketType & { id: string })[],
    quantities: Readonly<Record<string, number>>,
    locale: string,
    t: (key: string) => string,
): string {
    const chosen = ticketTypes
        .map((type) => ({ type, quantity: normalizePublicBookingTicketQuantity(quantities[type.id]) }))
        .filter(({ quantity }) => quantity > 0);
    const isPriced = ({ type }: { type: PricedTicketType }): boolean =>
        !type.is_pay_what_you_can && type.price_cents !== null;
    const cents = chosen
        .filter(isPriced)
        .reduce((sum, { type, quantity }) => sum + (type.price_cents ?? 0) * quantity, 0);
    const openPrices = chosen
        .filter((choice) => !isPriced(choice))
        .map(({ type }) => formatTicketTypePrice(type, locale, t));

    if (cents === 0 && openPrices.length === 0) {
        return chosen.length === 0 ? formatPriceCents(0, locale) : t('ticketPrice.free');
    }
    return [...(cents > 0 ? [formatPriceCents(cents, locale)] : []), ...new Set(openPrices)]
        .map((part, index) => (index === 0 ? part : part.charAt(0).toLowerCase() + part.slice(1)))
        .join(' + ');
}
