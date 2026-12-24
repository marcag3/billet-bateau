import { describe, expect, it } from 'vitest';
import { tripCardHull } from '../../utilities/control-panel-trip-card-layout';

describe('tripCardHull', () => {
    it('keeps the shape of the boat up to the minimum height', () => {
        expect(tripCardHull(0)).toEqual(tripCardHull(720));
        expect(tripCardHull(720).viewBox).toBe('0 0 200 480');
    });

    it('makes the sides longer for a taller card, not the bow or the stern', () => {
        const { viewBox, path } = tripCardHull(1020);

        expect(viewBox).toBe('0 0 200 680');
        expect(path).toContain('M 100 12 C 55 35, 16 130, 16 250 V 450 C 16 550, 40 630, 60 655');
    });
});
