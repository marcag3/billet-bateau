import { describe, expect, it } from 'vitest';
import { currentTripVoyage, findTripVoyage } from '../../utilities/trip-voyage';
import currentVoyage from '../../../../tests/Fixtures/current-voyage-cases.json';

describe('currentTripVoyage', () => {
    it.each(currentVoyage.cases)(
        'picks the same departure as the server: $name',
        ({ voyages, current }) => {
            expect(currentTripVoyage(voyages)?.id).toBe(current);
        },
    );
});

describe('findTripVoyage', () => {
    const voyages = [
        { id: 'v1', trip_id: 'trip-1', status: 'draft' },
        { id: 'v2', trip_id: 'trip-1', status: 'cancelled' },
        { id: 'v3', trip_id: 'trip-2', status: 'underway' },
    ];

    it.each([
        { case: 'the current one of the trip', tripId: 'trip-1', voyageId: undefined, found: 'v2' },
        { case: 'the one of the page', tripId: 'trip-1', voyageId: 'v1', found: 'v1' },
        { case: 'the current one when the one of the page is gone', tripId: 'trip-1', voyageId: 'v9', found: 'v2' },
        { case: 'none', tripId: 'trip-9', voyageId: undefined, found: undefined },
    ])('finds $case', ({ tripId, voyageId, found }) => {
        expect(findTripVoyage(voyages, tripId, voyageId)?.id).toBe(found);
    });
});
