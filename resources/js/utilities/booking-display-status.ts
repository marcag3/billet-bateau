import type { BookingConfirmationState } from './booking-confirmation';

export type BookingDisplayStatus = BookingConfirmationState | 'cancelled';

/** The icons are those of the trip card and of the state of a trip, for the same meaning. */
export const BOOKING_DISPLAY_STATUS: Readonly<
    Record<BookingDisplayStatus, { labelKey: string; icon: string; color: string }>
> = {
    confirmed: { labelKey: 'programsControlAdmin.bookingStatusConfirmed', icon: 'event_available', color: 'primary' },
    pending: { labelKey: 'programsControlAdmin.bookingStatusPending', icon: 'mark_email_unread', color: 'orange-10' },
    expired: { labelKey: 'programsControlAdmin.bookingStatusExpired', icon: 'timer_off', color: 'grey-7' },
    cancelled: { labelKey: 'programsControlAdmin.bookingStatusCancelled', icon: 'event_busy', color: 'grey-7' },
};
