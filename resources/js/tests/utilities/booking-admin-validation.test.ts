import { describe, expect, it } from 'vitest';
import { tripHasCapacityForBookingMove } from '../../utilities/booking-admin-validation';

describe('tripHasCapacityForBookingMove', () => {
    it('allows when capacity is null', () => {
        expect(
            tripHasCapacityForBookingMove({
                tripCapacity: null,
                activeBookedTicketCount: 10,
                bookingTicketCount: 5,
            }),
        ).toBe(true);
    });

    it('allows when active plus booking tickets fit capacity', () => {
        expect(
            tripHasCapacityForBookingMove({
                tripCapacity: 10,
                activeBookedTicketCount: 7,
                bookingTicketCount: 3,
            }),
        ).toBe(true);
    });

    it('blocks when active plus booking tickets exceed capacity', () => {
        expect(
            tripHasCapacityForBookingMove({
                tripCapacity: 10,
                activeBookedTicketCount: 8,
                bookingTicketCount: 3,
            }),
        ).toBe(false);
    });
});
