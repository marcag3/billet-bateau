import { computed, ref, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BookingTicketOutput } from '../powersync/booking-tickets.collection';
import type { PassengerOutput } from '../powersync/passengers.collection';
import { ticketsWithoutPassenger } from '../utilities/booking-attendance';
import { isControlPanelTripFinished } from '../utilities/control-panel-day-board';
import {
    buildManifestEntries,
    manifestEntryBoarding,
    manifestEntryBoardLabel,
    manifestStateCounts,
    type ControlPanelBookingTicketRow,
} from '../utilities/control-panel-manifest';
import { useCheckInDialog } from './useCheckInDialog';
import { useConfirmDialog } from './useConfirmDialog';
import { useControlPanelCheckIn } from './useControlPanelCheckIn';
import type { ControlPanelTripCardModel } from './useControlPanelDayBoard';
import { useControlPanelUndoCheckIn } from './useControlPanelUndoCheckIn';
import { useOtherDayBoarding } from './useOtherDayBoarding';

/**
 * Check-in of one booking, outside its trip card. Who can board and what the button says come from the
 * line of the booking on that card, so both always agree.
 */
export function useControlBookingCheckIn(booking: {
    id: Readonly<Ref<string>>;
    contactName: Readonly<Ref<string>>;
    /** Card of the trip of the booking. */
    card: Readonly<Ref<ControlPanelTripCardModel | null>>;
    tickets: Readonly<Ref<BookingTicketOutput[]>>;
    passengers: Readonly<Ref<PassengerOutput[]>>;
    programTimezone: Readonly<Ref<string>>;
    nowMs: Readonly<Ref<number>>;
}) {
    const { t } = useI18n();
    const { confirm } = useConfirmDialog();
    const { checkInBooking } = useControlPanelCheckIn();
    const { undoCheckInForBooking } = useControlPanelUndoCheckIn();

    const { otherDayNotice: noticeOf, confirmOtherDay } = useOtherDayBoarding(
        booking.programTimezone,
        booking.nowMs,
    );

    const isCheckingIn = ref(false);
    /** A booking moved to another trip while staff choose does not board there. */
    const checkInDialog = useCheckInDialog((tripId) =>
        String(booking.card.value?.trip.id) === tripId ? booking.card.value : null,
    );

    const manifestEntry = computed(() => {
        const card = booking.card.value;
        return card == null
            ? null
            : (buildManifestEntries(card, card.trip.capacity).find(
                  (entry) => entry.bookingId === booking.id.value,
              ) ?? null);
    });

    const hasBoarded = computed(() => booking.passengers.value.length > 0);

    /**
     * « 2 présents sur 4 », then the states that the numbers do not tell: « 1 place cédée ». Nobody is
     * present on a cancelled trip: « 1 était à bord · 2 billets ».
     */
    const attendanceLabel = computed((): string => {
        const people = manifestEntry.value?.people ?? [];
        if (people.some(({ state }) => state === 'wasOnBoard')) {
            return manifestStateCounts(people, t).join(' · ');
        }
        const count = booking.passengers.value.length;
        const total =
            count + ticketsWithoutPassenger(booking.tickets.value, booking.passengers.value).length;
        const others = people.filter(
            ({ state }) => state === 'absent' || state === 'released',
        );
        return [
            t('programsControlAdmin.presentOfTotal', { count, total }, count),
            ...manifestStateCounts(others, t),
        ].join(' · ');
    });

    /** The date of a trip that is not today, to read before anyone boards. */
    const otherDayNotice = computed(() => noticeOf(booking.card.value?.trip));

    const boarding = computed(() =>
        manifestEntry.value == null ? null : manifestEntryBoarding(manifestEntry.value),
    );

    const boardLabel = computed(() =>
        manifestEntry.value == null ? undefined : manifestEntryBoardLabel(manifestEntry.value, t),
    );

    /** Why someone who has not boarded cannot board. */
    const boardBlockedReason = computed((): string => {
        const isEveryoneOnBoard = (manifestEntry.value?.people ?? []).every(({ ticket }) => ticket == null);
        if (boarding.value != null || isEveryoneOnBoard) {
            return '';
        }
        return isControlPanelTripFinished(booking.card.value?.voyage ?? null)
            ? t('programsControl.departureFinished')
            : t('programsControl.capacityFull');
    });

    /** The server refuses to change the manifest of a departure that has arrived. */
    const undoBlockedReason = computed((): string => {
        const voyage = booking.card.value?.voyage ?? null;
        if (!hasBoarded.value || !isControlPanelTripFinished(voyage)) {
            return '';
        }
        return voyage?.status === 'completed'
            ? t('programsControlAdmin.undoBlockedByArrival')
            : t('programsControlAdmin.undoBlockedByCancellation');
    });

    const canUndoCheckIn = computed(() => hasBoarded.value && undoBlockedReason.value === '');

    async function board(
        card: ControlPanelTripCardModel | null,
        tickets: ControlPanelBookingTicketRow[],
    ): Promise<void> {
        if (isCheckingIn.value) {
            return;
        }
        isCheckingIn.value = true;
        try {
            await checkInBooking({ card, bookingId: booking.id.value, tickets });
        } finally {
            isCheckingIn.value = false;
        }
    }

    function onBoard(): void {
        const card = booking.card.value;
        const tickets = boarding.value?.tickets ?? [];
        if (card == null) {
            return;
        }
        checkInDialog.listTickets(card, tickets);
        if (tickets.length > 1) {
            checkInDialog.isOpen.value = true;
            return;
        }
        if (tickets.length === 1 && otherDayNotice.value !== '') {
            const [{ id, name }] = tickets;
            confirmOtherDay({ trip: card.trip, guestName: name, onOk: () => onConfirmCheckIn([id]) });
            return;
        }
        void board(card, tickets);
    }

    function onConfirmCheckIn(ticketIds: string[]): void {
        void board(checkInDialog.card.value, checkInDialog.takeAnswer(ticketIds));
    }

    function onUndoCheckIn(): void {
        const count = booking.passengers.value.length;
        confirm({
            title: t('programsControl.undoCheckIn'),
            message: t('programsControl.undoCheckInConfirm', { name: booking.contactName.value, count }, count),
            okLabel: t('programsControl.undoCheckIn'),
            cancelLabel: t('programsControl.keepCheckIn'),
            isDestructive: true,
            onOk: () => undoCheckInForBooking(booking.id.value, booking.passengers.value),
        });
    }

    return {
        manifestEntry,
        hasBoarded,
        attendanceLabel,
        boardLabel,
        boardBlockedReason,
        otherDayNotice,
        undoBlockedReason,
        canUndoCheckIn,
        isCheckingIn,
        checkInDialogOpen: checkInDialog.isOpen,
        checkInTickets: checkInDialog.tickets,
        checkInBlockedLabels: checkInDialog.blockedLabels,
        onBoard,
        onConfirmCheckIn,
        onUndoCheckIn,
    };
}
