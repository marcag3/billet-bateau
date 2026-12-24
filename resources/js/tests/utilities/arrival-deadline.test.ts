import { describe, expect, it } from 'vitest';
import { formatArrivalDeadline } from '../../utilities/arrival-deadline';

describe('formatArrivalDeadline', () => {
    it('gives the program-local time 5 minutes before departure', () => {
        const departure = '2026-06-19T18:00:00Z';

        expect(formatArrivalDeadline(departure, 'America/Toronto', 'fr').replace(/\s/g, ' ')).toBe('13 h 55');
        expect(formatArrivalDeadline(departure, 'America/Vancouver', 'en').replace(/\s/g, ' ')).toBe('10:55 AM');
    });

    it('is empty without a valid departure', () => {
        expect(formatArrivalDeadline('', 'America/Toronto', 'fr')).toBe('');
    });
});
