import type { CreatedBookingPayload, PublicBookingStatus } from '../models/public-booking/public-booking.types';

export function publicBookingStatus({ status, confirmation_expires_at }: CreatedBookingPayload): PublicBookingStatus {
    return status ?? (confirmation_expires_at === null ? 'confirmed' : 'pending');
}

/** Whether the guest still has their seats. */
export function isComingBooking(booking: CreatedBookingPayload): boolean {
    return ['pending', 'confirmed'].includes(publicBookingStatus(booking));
}
