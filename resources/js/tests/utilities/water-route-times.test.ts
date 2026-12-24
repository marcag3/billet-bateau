import { describe, expect, it } from 'vitest';
import { defaultPreparationMinutes, timeOnWaterMinutes } from '../../utilities/water-route-times';

describe('water route times', () => {
    it.each([
        [60, 15],
        [16, 15],
        [15, 0],
        [5, 0],
    ])('prepares the passengers of a route of %i minutes for %i minutes', (total, expected) => {
        expect(defaultPreparationMinutes(total)).toBe(expected);
    });

    it.each([
        [60, 15, 45],
        [60, 0, 60],
        [60, 60, null],
        [60, null, null],
        [null, 15, null],
    ])('leaves, of %s minutes with %s of preparation, %s on the water', (total, preparation, expected) => {
        expect(timeOnWaterMinutes(total, preparation)).toBe(expected);
    });
});
