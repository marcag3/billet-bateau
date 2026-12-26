import { freeSeatCount, seatCapacity } from './trip-seats';

/** `t` of vue-i18n, with the number that picks the plural form. */
export type TranslatePlural = (key: string, named: Record<string, number>, plural: number) => string;

/** « 6/10 places prises », or « 6 places prises » without a known capacity. */
export function seatsTakenLabel(
    taken: number,
    capacity: number | null | undefined,
    t: TranslatePlural,
): string {
    const seats = seatCapacity(capacity);
    return seats === null
        ? t('seats.taken', { count: taken }, taken)
        : t('seats.takenOfCapacity', { taken, capacity: seats }, seats);
}

/** « 6/10 », or « 6 » without a known capacity: where there is no room for `seatsTakenLabel()`. */
export function seatsTakenShortLabel(taken: number, capacity: number | null | undefined): string {
    const seats = seatCapacity(capacity);
    return seats === null ? String(taken) : `${taken}/${seats}`;
}

/** « 2 personnes de trop », or an empty text when everyone has a seat. */
export function overbookedLabel(
    taken: number,
    capacity: number | null | undefined,
    t: TranslatePlural,
): string {
    const seats = seatCapacity(capacity);
    const excess = seats === null ? 0 : taken - seats;
    return excess > 0 ? t('seats.overbooked', { count: excess }, excess) : '';
}

/** « 3 places libres », « Complet » or « Complet (2 personnes de trop) ». Empty without a known capacity. */
export function seatsFreeLabel(
    taken: number,
    capacity: number | null | undefined,
    t: TranslatePlural,
): string {
    const free = freeSeatCount(taken, capacity);
    if (free === null) {
        return '';
    }
    const label = t('seats.free', { count: free }, free);
    const overbooked = overbookedLabel(taken, capacity, t);
    return overbooked.length > 0 ? `${label} (${overbooked})` : label;
}
