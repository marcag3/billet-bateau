import { computed, ref, type Ref } from 'vue';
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
 * @param followCard Gives the live card of the trip with this id, null once the trip is gone.
 */
export function useCheckInDialog(
    followCard: (tripId: Readonly<Ref<string>>) => Readonly<Ref<ControlPanelTripCardModel | null>>,
) {
    const { t } = useI18n();

    const isOpen = ref(false);
    const tripId = ref('');
    const tickets = ref<ControlPanelBookingTicketRow[]>([]);

    const card = followCard(tripId);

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
    }

    /** The listed tickets that staff chose. */
    function chosenTickets(ticketIds: string[]): ControlPanelBookingTicketRow[] {
        return tickets.value.filter((ticket) => ticketIds.includes(ticket.id));
    }

    return { isOpen, tripId, tickets, card, blockedLabels, listTickets, chosenTickets };
}
