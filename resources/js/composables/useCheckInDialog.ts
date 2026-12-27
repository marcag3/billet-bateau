import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ticketBoardingBlock, type ControlPanelBookingTicketRow } from '../utilities/control-panel-manifest';
import type { ControlPanelTripCardModel } from './useControlPanelDayBoard';

const BLOCK_LABEL_KEYS = {
    onBoard: 'programsControl.ticketAlreadyOnBoard',
    unlisted: 'programsControl.ticketNoLongerListed',
} as const;

/**
 * The tickets of « Qui est présent ? », or of the question about another day. They stay the ones shown when
 * staff opened it, so that no name moves under a finger: those that can no longer board are only marked.
 *
 * @param findCard The card of a trip as it is now, or null once the trip is gone.
 */
export function useCheckInDialog(findCard: (tripId: string) => ControlPanelTripCardModel | null) {
    const { t } = useI18n();

    const isOpen = ref(false);
    const tripId = ref('');
    const tickets = ref<ControlPanelBookingTicketRow[]>([]);
    let isAnswered = false;

    const card = computed(() => findCard(tripId.value));

    /** By ticket id, what another device changed since. */
    const blockedLabels = computed((): Record<string, string> =>
        Object.fromEntries(
            tickets.value.flatMap(({ id }) => {
                const block = ticketBoardingBlock(id, card.value);
                return block === null ? [] : [[id, t(BLOCK_LABEL_KEYS[block])]];
            }),
        ),
    );

    function listTickets(tripCard: ControlPanelTripCardModel, listed: ControlPanelBookingTicketRow[]): void {
        tripId.value = String(tripCard.trip.id);
        tickets.value = listed;
        isAnswered = false;
    }

    /** The listed tickets that staff chose. None the second time: a double click counts once. */
    function takeAnswer(ticketIds: string[]): ControlPanelBookingTicketRow[] {
        if (isAnswered) {
            return [];
        }
        isAnswered = true;
        return tickets.value.filter((ticket) => ticketIds.includes(ticket.id));
    }

    return { isOpen, tripId, tickets, card, blockedLabels, listTickets, takeAnswer };
}
