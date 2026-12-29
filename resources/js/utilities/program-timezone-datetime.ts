import { DEFAULT_PROGRAM_TIMEZONE } from '../composables/useTimezoneOptions';

export type DateTimeFormatOptions = {
    dateStyle?: 'full' | 'long' | 'medium' | 'short';
    timeStyle?: 'full' | 'long' | 'medium' | 'short';
    hour?: '2-digit' | 'numeric';
    minute?: '2-digit' | 'numeric';
    weekday?: 'long';
    day?: 'numeric';
    month?: 'long' | 'short';
};

/** The app says « fr », and Canadian French writes « 13 h 55 » where French writes « 13:55 ». */
export function toIntlLocale(locale: string): string {
    return locale === 'fr' ? 'fr-CA' : locale;
}

export function resolveProgramTimezone(timezone: string | null | undefined): string {
    const trimmed = String(timezone ?? '').trim();

    return trimmed.length > 0 ? trimmed : DEFAULT_PROGRAM_TIMEZONE;
}

/** The collections yield `Date` objects. In a table, ISO strings sort by date, and their text does not. */
export function toIsoOrNull(value: Date | string | null | undefined): string | null {
    const date = new Date(value ?? '');

    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function formatIsoInTimezone(
    iso: string,
    timezone: string,
    locale: string,
    options: DateTimeFormatOptions,
): string {
    const trimmed = String(iso).trim();
    if (trimmed.length === 0) {
        return '—';
    }

    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) {
        return trimmed;
    }

    try {
        return new Intl.DateTimeFormat(locale, {
            ...options,
            timeZone: resolveProgramTimezone(timezone),
        }).format(date);
    } catch {
        return trimmed;
    }
}

/** Format a date without a time (`YYYY-MM-DD`). It names the same day on every device. */
export function formatYmd(
    ymd: string,
    locale: string,
    options: Intl.DateTimeFormatOptions,
): string {
    try {
        return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(
            new Date(`${ymd}T00:00:00Z`),
        );
    } catch {
        return ymd;
    }
}

/** `YYYY-MM-DD` of a date built with `Date.UTC()`, for calculations on dates without a time. */
export function utcDateToYmd(date: Date): string {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
    const [y, m, d] = ymd.split('-').map((x) => Number(x));
    return utcDateToYmd(new Date(Date.UTC(y, m - 1, d + deltaDays)));
}

/** Whether `value` is a real calendar date in `YYYY-MM-DD`. */
export function isValidCalendarDateYmd(value: string): boolean {
    const ymd = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
        return false;
    }
    const [year, month, day] = ymd.split('-').map((part) => Number(part));

    return utcDateToYmd(new Date(Date.UTC(year, month - 1, day))) === ymd;
}

const ymdFormatters = new Map<string, Intl.DateTimeFormat>();

/** Kept by timezone: to build one takes far longer than to format, and the tables check thousands of rows. */
function ymdFormatter(timeZone: string): Intl.DateTimeFormat {
    const formatter =
        ymdFormatters.get(timeZone) ??
        new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    ymdFormatters.set(timeZone, formatter);

    return formatter;
}

export function toTimezoneDateYmd(isoDatetime: string, timezone: string): string | null {
    const trimmed = String(isoDatetime).trim();
    if (trimmed.length === 0) {
        return null;
    }

    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) {
        return null;
    }

    try {
        return ymdFormatter(resolveProgramTimezone(timezone)).format(date);
    } catch {
        return null;
    }
}

/**
 * Today's date for the program, whatever the timezone of the device.
 * In a component, use `useProgramToday()`: it follows the clock.
 */
export function programTodayYmd(
    timezone: string | null | undefined,
    nowMs: number = Date.now(),
): string {
    const now = new Date(nowMs).toISOString();

    return (
        toTimezoneDateYmd(now, resolveProgramTimezone(timezone)) ??
        toTimezoneDateYmd(now, DEFAULT_PROGRAM_TIMEZONE)!
    );
}

export function isoToProgramDateAndTime(
    iso: string,
    timezone: string,
): { date: string; time: string } {
    const trimmed = String(iso).trim();
    if (trimmed.length === 0) {
        return { date: '', time: '' };
    }

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
        return { date: '', time: '' };
    }

    const tz = resolveProgramTimezone(timezone);

    try {
        const dateFormatter = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        });
        const timeFormatter = new Intl.DateTimeFormat('en-GB', {
            timeZone: tz,
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
        });

        const datePart = dateFormatter.format(parsed).replaceAll('/', '-');
        const timePart = timeFormatter.format(parsed);

        return { date: datePart, time: timePart };
    } catch {
        return { date: '', time: '' };
    }
}

function getTimeZoneOffsetMs(timeZone: string, at: Date): number {
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        timeZoneName: 'shortOffset',
    });
    const offsetPart =
        formatter.formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
    const match = offsetPart.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if (match == null) {
        return 0;
    }

    const sign = match[1] === '-' ? -1 : 1;
    const hours = Number(match[2]);
    const minutes = match[3] != null ? Number(match[3]) : 0;

    return sign * (hours * 60 + minutes) * 60_000;
}

/**
 * Whether the device's clock shows other times than the program's, today or in the other season.
 */
export function deviceClockDiffersFromProgram(
    timezone: string,
    nowMs: number = Date.now(),
): boolean {
    const year = new Date(nowMs).getUTCFullYear();

    try {
        return [nowMs, Date.UTC(year, 0, 1), Date.UTC(year, 6, 1)].some((ms) => {
            const at = new Date(ms);

            return (
                getTimeZoneOffsetMs(resolveProgramTimezone(timezone), at) !==
                -at.getTimezoneOffset() * 60_000
            );
        });
    } catch {
        return true;
    }
}

const DAY_MS = 24 * 60 * 60_000;

/**
 * Convert program-local wall clock (YYYY-MM-DD + HH:mm) to a UTC ISO string.
 *
 * When clocks change, a time that happens twice means the first one, and a time that is skipped
 * moves forward by the length of the gap, as `Date` does.
 */
export function programWallClockToIso(
    dateYmd: string,
    timeHm: string,
    timezone: string,
): string {
    const date = String(dateYmd).trim();
    let time = String(timeHm).trim();
    if (time.length === 5 && time[2] === ':') {
        time = `${time}:00`;
    }

    const [year, month, day] = date.split('-').map((part) => Number(part));
    const [hour, minute, second = 0] = time.split(':').map((part) => Number(part));
    const tz = resolveProgramTimezone(timezone);

    const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
    const offsetBefore = getTimeZoneOffsetMs(tz, new Date(utcGuess - DAY_MS));
    const offsetAfter = getTimeZoneOffsetMs(tz, new Date(utcGuess + DAY_MS));
    const instant =
        [offsetBefore, offsetAfter]
            .map((offsetMs) => new Date(utcGuess - offsetMs))
            .find((at) => at.getTime() + getTimeZoneOffsetMs(tz, at) === utcGuess) ??
        new Date(utcGuess - offsetBefore);

    return instant.toISOString();
}

/**
 * The instants between which this day falls in the timezone, `to` left out: 23 or 25 hours when clocks change. Like
 * `programTodayYmd()`, an old browser that does not know the timezone gets the default one.
 */
export function programDayRange(dateYmd: string, timezone: string): { from: string; to: string } {
    const isKnown = toTimezoneDateYmd(new Date(0).toISOString(), timezone) !== null;
    const knownTimezone = isKnown ? timezone : DEFAULT_PROGRAM_TIMEZONE;

    return {
        from: programWallClockToIso(dateYmd, '00:00', knownTimezone),
        to: programWallClockToIso(addDaysToYmd(dateYmd, 1), '00:00', knownTimezone),
    };
}

/** A time that a voice reads well: « 14 h 30 », « 11 h » or "11:00 AM". The clock format « 11:00 » is read as a duration. */
export function formatSpokenTime(iso: string, timezone: string, locale: string): string {
    if (!locale.startsWith('fr')) {
        return formatIsoInTimezone(iso, timezone, locale, { timeStyle: 'short' });
    }

    return formatIsoInTimezone(iso, timezone, 'fr-CA', { timeStyle: 'short' })
        .replace(/^0(?=\d)/, '')
        .replace(/(?<=h)\s00$/, '');
}

/** « jeudi 24 décembre 2026 à 14 h 30 » */
export function formatFullDeparture(iso: string, timezone: string, locale: string): string {
    return formatIsoInTimezone(iso, timezone, toIntlLocale(locale), { dateStyle: 'full', timeStyle: 'short' });
}

export function formatDepartureParts(
    iso: string,
    timezone: string,
    locale: string,
): { date: string; time: string } {
    return {
        date: formatIsoInTimezone(iso, timezone, locale, { dateStyle: 'medium' }),
        time: formatIsoInTimezone(iso, timezone, locale, { timeStyle: 'short' }),
    };
}

export function formatDepartureLabel(
    iso: string,
    timezone: string,
    locale: string,
): string {
    const { date, time } = formatDepartureParts(iso, timezone, locale);

    return `${date}\n${time}`;
}
