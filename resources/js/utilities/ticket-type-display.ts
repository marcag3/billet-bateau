/** Every price is in Canadian dollars: programs have no currency of their own. */
const CURRENCY = 'CAD';

/** « 25,00 $ » or "$25.00". */
function formatPriceCents(cents: number, locale: string): string {
    return new Intl.NumberFormat(locale.startsWith('fr') ? 'fr-CA' : 'en-CA', {
        style: 'currency',
        currency: CURRENCY,
    }).format(cents / 100);
}

export function formatTicketTypePrice(
    ticketType: { price_cents: number | null; is_pay_what_you_can: boolean | null },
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
