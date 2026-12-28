import { cleanPhone, cleanText } from './clean-text';

export type SearchableRow = Record<string, unknown>;

/**
 * People type « helene » for « Hélène », and a normal space for the no-break one of a pasted number. Every search
 * compares its texts with it.
 */
export function foldForSearch(text: string): string {
    return cleanText(text).normalize('NFD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/\s+/g, ' ').toLowerCase();
}

/** A local number, without its area code. Fewer digits may be a time or a part of a date. */
const MIN_PHONE_DIGITS = 7;
const PHONE_TEXT = /^\+?[\d\s().\u2010-\u2013-]+$/;
const DATE_TEXT = /^(\d{4}\D\d{1,2}\D\d{1,2}|\d{1,2}\D\d{1,2}\D\d{4})$/;

/** The digits of a typed phone number, without the 1 of North America, or `null` for any other text. */
function typedPhoneDigits(searchText: string, minDigits: number): string | null {
    const text = cleanPhone(searchText);
    const digits = text.replace(/\D/g, '');

    return PHONE_TEXT.test(text) && !DATE_TEXT.test(text) && digits.length >= minDigits
        ? digits.replace(/^1/, '')
        : null;
}

/** With `phoneField`, a typed phone number is found whatever its separators. */
export function filterRowsBySearch<T extends SearchableRow>(
    rows: T[],
    searchText: string,
    searchableFields: Array<(row: T) => string | null | undefined>,
    phoneField?: (row: T) => string | null | undefined,
    minPhoneDigits = MIN_PHONE_DIGITS,
): T[] {
    const needle = foldForSearch(searchText);
    if (needle.length === 0) {
        return rows;
    }

    const phoneDigits = phoneField == null ? null : typedPhoneDigits(searchText, minPhoneDigits);

    return rows.filter(
        (row) =>
            searchableFields.some((field) => foldForSearch(String(field(row) ?? '')).includes(needle)) ||
            (phoneDigits != null && String(phoneField?.(row) ?? '').replace(/\D/g, '').includes(phoneDigits)),
    );
}
