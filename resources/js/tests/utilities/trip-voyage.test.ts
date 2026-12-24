import { describe, expect, it } from 'vitest';
import { canDeleteVoyage, currentTripVoyage } from '../../utilities/trip-voyage';
import currentVoyage from '../../../../tests/Fixtures/current-voyage-cases.json';

describe('currentTripVoyage', () => {
    it.each(currentVoyage.cases)(
        'picks the same departure as the server: $name',
        ({ voyages, current }) => {
            expect(currentTripVoyage(voyages)?.id).toBe(current);
        },
    );
});

describe('canDeleteVoyage', () => {
    it.each([
        { status: 'draft', trip_id: 'trip-1', expected: true },
        { status: 'ready', trip_id: 'trip-1', expected: true },
        { status: 'underway', trip_id: 'trip-1', expected: false },
        { status: 'completed', trip_id: 'trip-1', expected: false },
        { status: 'cancelled', trip_id: 'trip-1', expected: false },
        { status: 'cancelled', trip_id: null, expected: true },
    ])('$status, on the trip $trip_id: $expected', ({ expected, ...voyage }) => {
        expect(canDeleteVoyage(voyage)).toBe(expected);
    });
});
