export type BookingConfirmationState = 'confirmed' | 'pending' | 'expired';

/**
 * A public booking holds its seats until `confirmation_expires_at`, while its guest confirms their
 * email address; null means confirmed. The state is derived from the clock, so it is right offline too.
 */
export function bookingConfirmationState(
    confirmationExpiresAt: string | null | undefined,
    nowMs: number,
): BookingConfirmationState {
    if (confirmationExpiresAt == null || confirmationExpiresAt.trim() === '') {
        return 'confirmed';
    }

    return new Date(confirmationExpiresAt).getTime() > nowMs ? 'pending' : 'expired';
}
