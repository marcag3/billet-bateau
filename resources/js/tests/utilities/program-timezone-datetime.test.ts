import { describe, expect, it, vi } from 'vitest';
import {
    addDaysToYmd,
    deviceClockDiffersFromProgram,
    formatDepartureLabel,
    formatSpokenTime,
    formatYmd,
    isoToProgramDateAndTime,
    isValidCalendarDateYmd,
    programTodayYmd,
    programDayRange,
    programWallClockToIso,
    toTimezoneDateYmd,
} from '../../utilities/program-timezone-datetime';

describe('program-timezone-datetime', () => {
    it('addDaysToYmd shifts calendar days', () => {
        expect(addDaysToYmd('2026-06-01', 1)).toBe('2026-06-02');
        expect(addDaysToYmd('2026-06-01', -1)).toBe('2026-05-31');
    });

    it('programWallClockToIso converts Montreal wall clock to UTC', () => {
        const iso = programWallClockToIso('2026-06-15', '14:00', 'America/Toronto');

        expect(iso).toBe('2026-06-15T18:00:00.000Z');
    });

    it('isoToProgramDateAndTime splits UTC instant into Montreal parts', () => {
        expect(
            isoToProgramDateAndTime('2026-06-15T18:00:00.000Z', 'America/Toronto'),
        ).toEqual({
            date: '2026-06-15',
            time: '14:00',
        });
    });

    it('toTimezoneDateYmd buckets by program timezone calendar day', () => {
        expect(
            toTimezoneDateYmd('2026-06-15T03:30:00.000Z', 'America/Toronto'),
        ).toBe('2026-06-14');
    });

    it('isValidCalendarDateYmd rejects invalid calendar dates', () => {
        expect(isValidCalendarDateYmd('2026-02-29')).toBe(false);
        expect(isValidCalendarDateYmd('2026-05-10')).toBe(true);
    });

    it('formatDepartureLabel uses program timezone', () => {
        const label = formatDepartureLabel(
            '2026-06-15T18:00:00.000Z',
            'America/Toronto',
            'en-CA',
        );

        expect(label).toContain('2:00');
    });

    it.each([
        ['fr', '2026-06-15T15:00:00Z', '11 h'],
        ['fr', '2026-06-15T13:05:00Z', '9 h 05'],
        ['fr', '2026-06-15T04:00:00Z', '0 h'],
        ['fr', '2026-06-15T14:00:00Z', '10 h'],
        ['en', '2026-06-15T18:30:00Z', '2:30 PM'],
    ])('formatSpokenTime in %s says %s as %s', (locale, iso, spoken) => {
        expect(formatSpokenTime(iso, 'America/Toronto', locale).replace(/\s/g, ' ')).toBe(spoken);
    });

    it.each([
        ['just before clocks go forward', '2026-03-08', '01:59', '2026-03-08T06:59:00.000Z'],
        ['a skipped time, moved forward', '2026-03-08', '02:30', '2026-03-08T07:30:00.000Z'],
        ['just after clocks go forward', '2026-03-08', '03:00', '2026-03-08T07:00:00.000Z'],
        ['a repeated time, the first one', '2026-11-01', '01:30', '2026-11-01T05:30:00.000Z'],
        ['just after clocks go back', '2026-11-01', '02:00', '2026-11-01T07:00:00.000Z'],
        ['midnight', '2026-06-15', '00:00', '2026-06-15T04:00:00.000Z'],
    ])('programWallClockToIso converts %s', (_case, date, time, iso) => {
        expect(programWallClockToIso(date, time, 'America/Toronto')).toBe(iso);
    });

    it('isoToProgramDateAndTime shows midnight as 00:00 of the new day', () => {
        expect(isoToProgramDateAndTime('2026-06-15T04:00:00.000Z', 'America/Toronto')).toEqual({
            date: '2026-06-15',
            time: '00:00',
        });
    });

    it.each(['Asia/Tokyo', 'America/Toronto', 'UTC'])('formatYmd names the same day on a device in %s', (deviceTimezone) => {
        vi.stubEnv('TZ', deviceTimezone);

        expect(formatYmd('2026-06-15', 'en-CA', { dateStyle: 'full' })).toBe('Monday, June 15, 2026');

        vi.unstubAllEnvs();
    });

    it('formatYmd returns a text that is not a date as it is', () => {
        expect(formatYmd('soon', 'en-CA', { dateStyle: 'full' })).toBe('soon');
    });

    it.each([
        ['a day of summer', '2026-07-04', 'America/Toronto', '2026-07-04T04:00:00.000Z', '2026-07-05T04:00:00.000Z'],
        ['a day of 23 hours', '2026-03-08', 'America/Toronto', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
        ['a day of 25 hours', '2026-11-01', 'America/Toronto', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
        ['the end of summer time in Paris', '2026-10-25', 'Europe/Paris', '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z'],
        ['a day without midnight', '2026-04-24', 'Africa/Cairo', '2026-04-23T22:00:00.000Z', '2026-04-24T21:00:00.000Z'],
        ['the last day of a year', '2026-12-31', 'Asia/Kolkata', '2026-12-30T18:30:00.000Z', '2026-12-31T18:30:00.000Z'],
        ['a timezone that the browser does not know', '2026-07-04', 'Nowhere/City', '2026-07-04T04:00:00.000Z', '2026-07-05T04:00:00.000Z'],
    ])('programDayRange gives the instants of %s', (_case, ymd, timezone, from, to) => {
        expect(programDayRange(ymd, timezone)).toEqual({ from, to });
    });

    it.each(['America/Toronto', 'Europe/Paris', 'Africa/Cairo', 'America/Havana', 'Australia/Lord_Howe', 'UTC'])(
        'programDayRange puts each instant of a year in the day that the clock shows in %s',
        (timezone) => {
            for (let n = 0; n < 366; n++) {
                const ymd = new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
                const { from, to } = programDayRange(ymd, timezone);
                const dayAt = (iso: string, ms: number) => toTimezoneDateYmd(new Date(Date.parse(iso) + ms).toISOString(), timezone);

                expect([dayAt(from, -1) === ymd, dayAt(from, 0), dayAt(to, -1), dayAt(to, 0) === ymd]).toEqual([false, ymd, ymd, false]);
            }
        },
    );

    describe('on a device in Tokyo, the timezone of all tests in vite.config.ts', () => {
        it('programTodayYmd gives the date of the program', () => {
            const now = Date.parse('2026-06-15T18:00:00.000Z');

            // eslint-disable-next-line no-restricted-syntax -- Checks that the tests do run in Tokyo.
            expect(new Date(now).getDate()).toBe(16);
            expect(programTodayYmd('America/Toronto', now)).toBe('2026-06-15');
            expect(programTodayYmd('Asia/Tokyo', now)).toBe('2026-06-16');
            expect(programTodayYmd(null, now)).toBe('2026-06-15');
        });

        it('deviceClockDiffersFromProgram is true for a program in Toronto only', () => {
            expect(deviceClockDiffersFromProgram('America/Toronto')).toBe(true);
            expect(deviceClockDiffersFromProgram('Asia/Tokyo')).toBe(false);
        });
    });

    it('deviceClockDiffersFromProgram sees a difference that only exists in the other season', () => {
        vi.stubEnv('TZ', 'America/Phoenix');
        const winter = Date.parse('2026-01-15T12:00:00.000Z');

        expect(deviceClockDiffersFromProgram('America/Denver', winter)).toBe(true);

        vi.unstubAllEnvs();
    });
});
