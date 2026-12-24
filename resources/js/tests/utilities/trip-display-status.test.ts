import { describe, expect, it } from 'vitest';
import { resolveTripDisplayStatus, TRIP_DISPLAY_STATUS } from '../../utilities/trip-display-status';

/** WCAG contrast of a `#rrggbb` color with white. */
function contrastWithWhite(hex: string): number {
    const [red, green, blue] = [1, 3, 5].map((start) => {
        const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 1.05 / (0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05);
}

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

it.each(Object.entries(TRIP_DISPLAY_STATUS))('keeps %s readable on white', (_status, { color }) => {
    expect(contrastWithWhite(color)).toBeGreaterThanOrEqual(4.5);
});
