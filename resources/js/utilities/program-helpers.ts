import { foldUnicodeForProgramSlug } from './program-slug';
import { DEFAULT_PROGRAM_TIMEZONE } from '../composables/useTimezoneOptions';
import { programTodayYmd, utcDateToYmd } from './program-timezone-datetime';

/**
 * @param {unknown} hex
 * @returns {string}
 */
export function normalizeThemeColor(hex: unknown): string {
    const trimmed = String(hex ?? '').trim();
    if (/^#[0-9A-Fa-f]{6}$/.test(trimmed)) {
        return trimmed.slice(0, 1) + trimmed.slice(1).toUpperCase();
    }
    return '#000000';
}

/**
 * @param {string} name
 * @param {string} id
 * @returns {string}
 */
export function buildInitialProgramSlug(name: string, id: string): string {
    const t = foldUnicodeForProgramSlug(name).toLowerCase();
    const kebab = t
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
    if (kebab.length > 0) {
        return kebab.slice(0, 200).replace(/-$/, '');
    }
    const h = id.replace(/-/g, '');
    return `p-${h.slice(0, 8)}`.toLowerCase();
}

/**
 * Program is archived when its season end date is strictly before today, in its own timezone.
 */
export function isProgramArchivedByEndDateYmd(
    endDate: string | null | undefined,
    timezone: string | null | undefined,
): boolean {
    if (typeof endDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        return false;
    }
    return endDate < programTodayYmd(timezone);
}

/**
 * Default program season: first day of current month through last day of the month six months ahead (matches server-side factory intent), in the timezone that a new program starts with.
 */
export function defaultProgramDateRange(): { startDate: string; endDate: string } {
    const [year, month] = programTodayYmd(DEFAULT_PROGRAM_TIMEZONE).split('-').map(Number);

    return {
        startDate: utcDateToYmd(new Date(Date.UTC(year, month - 1, 1))),
        endDate: utcDateToYmd(new Date(Date.UTC(year, month + 6, 0))),
    };
}
