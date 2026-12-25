import { formatIsoInTimezone } from './program-timezone-datetime';

/**
 * The product whose trips a slot creates. Nothing when none was chosen or when it is deleted: applying the
 * template day then skips the slot.
 */
export function slotProduct<P extends { id: unknown }>(
    slot: { product_id?: string | null },
    products: readonly P[],
): P | undefined {
    return slot.product_id == null
        ? undefined
        : products.find((product) => String(product.id) === String(slot.product_id));
}

/** `10:30:00` → `10:30` */
export function slotTimeHm(departureTime: string | null | undefined): string {
    return String(departureTime ?? '').trim().slice(0, 5);
}

/** « 10 h 30 » */
export function formatSlotTime(departureTime: string | null | undefined, locale: string): string {
    return formatIsoInTimezone(`2000-01-01T${slotTimeHm(departureTime)}:00Z`, 'UTC', locale, { timeStyle: 'short' });
}
