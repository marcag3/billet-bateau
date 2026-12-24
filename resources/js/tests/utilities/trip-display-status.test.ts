import { describe, expect, it } from 'vitest';
import { resolveTripDisplayStatus } from '../../utilities/trip-display-status';

describe('resolveTripDisplayStatus', () => {
    it.each([
        [null, 'scheduled'],
        ['draft', 'scheduled'],
        ['ready', 'boarding'],
        ['underway', 'on_water'],
        ['completed', 'returned'],
        ['cancelled', 'cancelled'],
    ])('shows a departure that is %s as %s', (voyageStatus, expected) => {
        expect(resolveTripDisplayStatus(voyageStatus)).toBe(expected);
    });
});
