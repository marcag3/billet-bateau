import { describe, expect, it } from 'vitest';
import { arrivalDeadline } from '../../utilities/arrival-deadline';

function deadline(departure: string, timezone: string, locale: string): string[] {
    const { day, time } = arrivalDeadline(departure, timezone, locale) ?? { day: '', time: '' };

    return [day, time].map((text) => text.replace(/\s/g, ' '));
}

describe('arrivalDeadline', () => {
    it('gives the program-local day and time 5 minutes before departure', () => {
        const departure = '2026-06-19T18:00:00Z';

        expect(deadline(departure, 'America/Toronto', 'fr')).toEqual(['vendredi 19 juin', '13 h 55']);
        expect(deadline(departure, 'America/Vancouver', 'en')).toEqual(['Friday, June 19', '10:55 AM']);
    });

    it('names the day before for a departure just after midnight', () => {
        expect(deadline('2027-01-01T05:02:00Z', 'America/Toronto', 'fr')).toEqual(['jeudi 31 décembre', '23 h 57']);
    });

    it('is null without a valid departure', () => {
        expect(arrivalDeadline('', 'America/Toronto', 'fr')).toBeNull();
    });
});
