import { describe, expect, it } from 'vitest';
import { canDeleteVoyage, canRestoreTrip, currentTripVoyage } from '../../utilities/trip-voyage';
import currentVoyage from '../../../../tests/Fixtures/current-voyage-cases.json';
import tripRestoration from '../../../../tests/Fixtures/trip-restoration-cases.json';

describe('currentTripVoyage', () => {
    it.each(currentVoyage.cases)(
        'picks the same departure as the server: $name',
        ({ voyages, current }) => {
            expect(currentTripVoyage(voyages)?.id).toBe(current);
        },
    );
});

describe('canRestoreTrip', () => {
    it.each(tripRestoration.cases)(
        'agrees with the server: $name',
        ({ departure, timezone, now, restorable }) => {
            const trip = { scheduled_departure_at: new Date(departure) };

            expect(canRestoreTrip(trip, timezone, Date.parse(now))).toBe(restorable);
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
