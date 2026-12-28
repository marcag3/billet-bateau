import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTimezoneOptions, isSupportedTimezone, timezoneName } from '../../composables/useTimezoneOptions';

const WINTER = new Date('2026-12-28T12:00:00Z');
const SUMMER = new Date('2026-07-01T12:00:00Z');

const { DateTimeFormat } = Intl;

/** A browser that refuses some options, as an old one does. */
function refuse(isRefused: (options: Intl.DateTimeFormatOptions) => boolean): void {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale, options = {}) {
        if (isRefused(options)) {
            throw new RangeError('Invalid option');
        }
        return new DateTimeFormat(locale, options);
    } as typeof Intl.DateTimeFormat);
}

const labelOf = (value: string, locale: string, at = WINTER) =>
    buildTimezoneOptions(locale, at).find((option) => option.value === value)?.label;

afterEach(() => {
    vi.restoreAllMocks();
});

describe('the time zones to choose from', () => {
    it('are written in the language of the app, with the offset of the season', () => {
        expect(labelOf('America/Toronto', 'fr')).toBe('Toronto, Montréal, Québec, Ottawa · heure de l’Est (UTC−5)');
        expect(labelOf('America/Toronto', 'fr', SUMMER)).toBe('Toronto, Montréal, Québec, Ottawa · heure de l’Est (UTC−4)');
        expect(labelOf('America/Toronto', 'en')).toBe('Toronto, Montréal, Québec, Ottawa · Eastern Time (GMT-5)');
        expect(labelOf('America/Argentina/Buenos_Aires', 'fr')).toBe('Buenos Aires · heure normale d’Argentine (UTC−3)');
        expect(labelOf('UTC', 'fr')).toBe('UTC (UTC+0)');
    });

    it('go from west to east', () => {
        const values = buildTimezoneOptions('fr', WINTER).map(({ value }) => value);
        const some = ['Pacific/Honolulu', 'America/Toronto', 'America/St_Johns', 'UTC', 'Europe/Paris', 'Asia/Kolkata'];

        expect(values.filter((value) => some.includes(value))).toEqual(some);
    });

    it('leave out one that this browser does not know', () => {
        refuse(({ timeZone }) => timeZone === 'America/Nuuk');

        expect(labelOf('America/Nuuk', 'fr')).toBeUndefined();
        expect(isSupportedTimezone('America/Nuuk')).toBe(false);
        expect(isSupportedTimezone('Europe/Kyiv')).toBe(true);
    });

    it('keep their cities in a browser that names neither the zones nor their offsets', () => {
        refuse(({ timeZoneName: style }) => style === 'longGeneric' || style === 'shortOffset');

        expect(labelOf('America/Toronto', 'fr')).toBe('Toronto, Montréal, Québec, Ottawa');
    });
});

it('names a time zone that the list does not have, and one that the browser does not know', () => {
    expect(timezoneName('America/Montreal', 'fr')).toBe('Montreal · heure de l’Est');
    expect(timezoneName('Mars/Olympus_Mons', 'fr')).toBe('Olympus Mons');
});
