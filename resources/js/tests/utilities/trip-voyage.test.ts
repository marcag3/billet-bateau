import { describe, expect, it } from 'vitest';
import { currentTripVoyage } from '../../utilities/trip-voyage';
import currentVoyage from '../../../../tests/Fixtures/current-voyage-cases.json';

describe('currentTripVoyage', () => {
    it.each(currentVoyage.cases)(
        'picks the same departure as the server: $name',
        ({ voyages, current }) => {
            expect(currentTripVoyage(voyages)?.id).toBe(current);
        },
    );
});
