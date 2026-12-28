import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { OTHER_CITIES, TIMEZONES } from '../data/timezones';
import { toIntlLocale } from '../utilities/program-timezone-datetime';

export const DEFAULT_PROGRAM_TIMEZONE = 'America/Toronto';

export type TimezoneOption = {
    value: string;
    label: string;
    /** `null` when the browser does not give it. */
    offsetMinutes: number | null;
};

/** What the browser calls this time zone, or `null` when it does not know the zone or this style. */
function browserName(timeZone: string, locale: string, style: 'longGeneric' | 'shortOffset', at: Date): string | null {
    try {
        const parts = new Intl.DateTimeFormat(toIntlLocale(locale), { timeZone, timeZoneName: style }).formatToParts(at);

        return parts.find(({ type }) => type === 'timeZoneName')?.value ?? null;
    } catch {
        return null;
    }
}

function isKnownToBrowser(timeZone: string): boolean {
    try {
        new Intl.DateTimeFormat('en', { timeZone });

        return true;
    } catch {
        return false;
    }
}

/** « UTC−3:30 » or « GMT-3:30 » → -210 */
function offsetMinutes(offset: string): number {
    const [, sign, hours, minutes] = offset.match(/([+\u2212-])(\d+)(?::(\d+))?/) ?? [];

    return (sign === '+' ? 1 : -1) * (Number(hours ?? 0) * 60 + Number(minutes ?? 0));
}

/** « Toronto, Montréal, Québec, Ottawa · heure de l’Est » */
export function timezoneName(timeZone: string, locale: string, at: Date = new Date()): string {
    const city = (timeZone.split('/').pop() ?? timeZone).replaceAll('_', ' ');
    const cities = [city, ...(OTHER_CITIES[timeZone] ?? [])].join(', ');
    const name = browserName(timeZone, locale, 'longGeneric', at);

    // A zone without a name gets its offset instead: « UTC+00:00 ».
    return name === null || /\d/.test(name) ? cities : `${cities} · ${name}`;
}

/** Works for a saved time zone that the list does not have too. */
export function timezoneOption(value: string, locale: string, at: Date = new Date()): TimezoneOption {
    const name = timezoneName(value, locale, at);
    const offset = browserName(value, locale, 'shortOffset', at);

    return offset === null
        ? { value, label: name, offsetMinutes: null }
        : { value, label: `${name} (${offset})`, offsetMinutes: offsetMinutes(offset) };
}

/** From west to east. */
export function buildTimezoneOptions(locale: string, at: Date = new Date()): TimezoneOption[] {
    const { compare } = new Intl.Collator(locale);

    return TIMEZONES.map((value) => timezoneOption(value, locale, at))
        .filter(({ value, offsetMinutes }) => offsetMinutes !== null || isKnownToBrowser(value))
        .sort((a, b) => (a.offsetMinutes ?? 0) - (b.offsetMinutes ?? 0) || compare(a.label, b.label));
}

export function isSupportedTimezone(value: string): boolean {
    return TIMEZONES.includes(value) && isKnownToBrowser(value);
}

/** The list takes a phone about 0.3 second to build: read it only once the menu opens. */
export function useTimezoneOptions() {
    const { locale } = useI18n();

    return { options: computed(() => buildTimezoneOptions(String(locale.value))) };
}
