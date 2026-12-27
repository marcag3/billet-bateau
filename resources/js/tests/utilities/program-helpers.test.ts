import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildInitialProgramSlug, defaultProgramDateRange, isProgramArchivedByEndDateYmd } from '../../utilities/program-helpers';

describe('program-helpers on a device in Tokyo', () => {
    beforeEach(() => {
        vi.stubEnv('TZ', 'Asia/Tokyo');
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime('2026-06-15T18:00:00.000Z');
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    it('keeps a program active until its last day ends in its own timezone', () => {
        expect(isProgramArchivedByEndDateYmd('2026-06-15', 'America/Toronto')).toBe(false);
        expect(isProgramArchivedByEndDateYmd('2026-06-14', 'America/Toronto')).toBe(true);
        expect(isProgramArchivedByEndDateYmd('2026-06-15', 'Asia/Tokyo')).toBe(true);
    });

    it('starts the default season in the current month of the default timezone', () => {
        vi.setSystemTime('2026-06-30T18:00:00.000Z');

        expect(defaultProgramDateRange()).toEqual({ startDate: '2026-06-01', endDate: '2026-12-31' });
    });
});

it('cuts the first slug of a program with a long name, without a dash at its end, which the local database refuses', () => {
    expect(buildInitialProgramSlug(`${'a'.repeat(199)} quai`, 'program-1')).toBe('a'.repeat(199));
});
