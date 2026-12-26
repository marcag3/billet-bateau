import { useI18n } from 'vue-i18n';
import { useBookingAdminCrud, type WalkInBookingUpsertInput } from './useBookingAdminCrud';
import { useControlPanelCheckIn } from './useControlPanelCheckIn';
import type { ControlPanelTripCardModel } from './useControlPanelDayBoard';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';
import { describeError } from '../utilities/describe-error';

export type WalkInBookingInput = Omit<WalkInBookingUpsertInput, 'tripId'> & {
    card: ControlPanelTripCardModel;
    /** Whether the guest boards at once. */
    boards: boolean;
};

export function useControlPanelWalkInBooking() {
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();
    const { createWalkInBooking, cancelWalkInBooking } = useBookingAdminCrud();
    const { boardTickets } = useControlPanelCheckIn();

    /** One notice for the sale and the boarding. */
    async function addWalkInBooking({ card, boards, ...sale }: WalkInBookingInput): Promise<void> {
        await runWithNotify(
            async () => {
                const { bookingId, ticketIds } = await createWalkInBooking({
                    ...sale,
                    tripId: String(card.trip.id),
                });
                if (!boards) {
                    return;
                }
                const tickets = ticketIds.map((id) => ({
                    id,
                    name: sale.contactName,
                    booking_id: bookingId,
                    ticket_type_id: null,
                }));
                try {
                    await boardTickets({ card, bookingId, tickets });
                } catch (error: unknown) {
                    // Staff who read only the reason would sell a second time.
                    const reason = describeError(error, t('programsControl.errorGeneric'));
                    throw new Error(t('programsControl.walkInNotCheckedIn', { reason }), { cause: error });
                }
            },
            {
                successMessage: t(boards ? 'programsControl.walkInCheckedIn' : 'programsControl.walkInAdded'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return { addWalkInBooking, cancelBooking: cancelWalkInBooking };
}
