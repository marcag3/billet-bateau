import { useI18n } from 'vue-i18n';
import { ulid } from 'ulid';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { useBookingAdminCrud } from './useBookingAdminCrud';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';
import { findTripVoyage, newTripVoyageId } from '../utilities/trip-voyage';
import type { ControlPanelTripCardModel } from './useControlPanelDayBoard';
import { isControlPanelTripFinished } from '../utilities/control-panel-day-board';
import {
    boardingExceedsCapacity,
    ticketBoardingBlock,
    type ControlPanelBookingTicketRow,
} from '../utilities/control-panel-manifest';

type BoardingInput = {
    card: ControlPanelTripCardModel;
    bookingId: string;
    tickets: ControlPanelBookingTicketRow[];
};

/** Tickets being boarded right now: a second press before they are on the manifest changes nothing. */
const boardingTicketIds = new Set<string>();

export function useControlPanelCheckIn() {
    const powersync = getAppPowerSyncContext();
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();
    const { confirmBooking } = useBookingAdminCrud();

    /**
     * Boards the tickets of one booking, except those that another device boarded meanwhile. Without a
     * notice: it throws the reason of a refusal.
     */
    async function boardTickets({ card, bookingId, tickets: chosenTickets }: BoardingInput): Promise<void> {
        const voyagesCol = powersync.collections.voyages.value;
        const checkInsCol = powersync.collections.check_ins.value;
        const passengersCol = powersync.collections.passengers.value;

        if (!voyagesCol || !checkInsCol || !passengersCol) {
            throw new Error('Collections not ready.');
        }

        const trip = card.trip;
        const tripId = String(trip.id);
        // Another device may have created it while the dialog was open.
        const [voyages, checkIns, passengers] = await Promise.all([
            voyagesCol.toArrayWhenReady(),
            checkInsCol.toArrayWhenReady(),
            passengersCol.toArrayWhenReady(),
        ]);
        const voyage = findTripVoyage(voyages, tripId) ?? card.voyage;

        // It may have arrived while the dialog was open. The server would accept the guests, for
        // devices that boarded them offline.
        if (isControlPanelTripFinished(voyage)) {
            throw new Error(t('programsControl.departureFinished'));
        }

        const waterRouteId = String(trip.water_route_id ?? '').trim();
        if (waterRouteId.length === 0) {
            throw new Error(t('programsControl.missingWaterRoute'));
        }

        const programId = String(trip.program_id ?? '').trim();
        if (programId.length === 0) {
            throw new Error(t('programsControl.missingProgram'));
        }

        // Before the seats are counted: someone on board already has one.
        const onBoardTicketIds = new Set(passengers.map((passenger) => passenger.booking_ticket_id));
        const tickets = chosenTickets.filter((ticket) => !onBoardTicketIds.has(ticket.id));
        if (tickets.length === 0) {
            throw new Error(t('programsControl.checkInAlreadyOnBoard'));
        }

        if (boardingExceedsCapacity(card, tickets, trip.capacity)) {
            throw new Error(t('programsControl.capacityFull'));
        }

        let voyageId = voyage?.id != null ? String(voyage.id) : '';

        if (voyageId.length === 0) {
            voyageId = newTripVoyageId(voyages, tripId);
            await voyagesCol
                .insert({
                    id: voyageId,
                    program_id: programId,
                    user_id: null,
                    trip_id: tripId,
                    water_route_id: waterRouteId,
                    scheduled_departure_at: null,
                    started_at: null,
                    arrived_at: null,
                    status: 'ready',
                })
                .isPersisted.promise;
        }

        const existingCheckIn = checkIns.find(
            (checkIn) => String(checkIn.booking_id ?? '').trim() === bookingId,
        );
        // One check-in per booking, sharing its id: two offline devices that each board
        // part of the same group then upload the same row instead of rejecting one another.
        const checkInId = existingCheckIn?.id ?? bookingId;
        if (existingCheckIn == null) {
            await checkInsCol
                .insert({
                    id: checkInId,
                    booking_id: bookingId,
                    voyage_id: voyageId,
                    notes: null,
                })
                .isPersisted.promise;
        }

        for (const ticket of tickets) {
            const name = ticket.name.trim();
            if (name.length === 0) {
                continue;
            }
            await passengersCol
                .insert({
                    id: ulid(),
                    voyage_id: voyageId,
                    name,
                    booking_id: bookingId,
                    booking_ticket_id: ticket.id,
                    check_in_id: checkInId,
                    notes: null,
                })
                .isPersisted.promise;
        }

        // Whoever boards is confirmed. Sent last: the server then sees the check-in and does not
        // email a confirmation to someone on the boat.
        if (tickets.some((ticket) => ticket.awaiting_confirmation)) {
            await confirmBooking(bookingId);
        }

        void powersync.refreshOutboxSnapshot();
    }

    /**
     * Boards the given tickets. The rest of the booking stays pending (absent after departure).
     *
     * @param input `card` is the one of now, or null when the trip is gone since staff chose the tickets.
     */
    async function checkInBooking(
        input: Omit<BoardingInput, 'card'> & { card: ControlPanelTripCardModel | null },
    ): Promise<void> {
        const bookingId = input.bookingId.trim();
        if (bookingId.length === 0) {
            return;
        }

        const ticketsForBooking = input.tickets.filter(
            (ticket) => String(ticket.booking_id).trim() === bookingId && !boardingTicketIds.has(ticket.id),
        );

        if (ticketsForBooking.length === 0) {
            return;
        }

        ticketsForBooking.forEach((ticket) => boardingTicketIds.add(ticket.id));
        await runWithNotify(
            async () => {
                const { card } = input;
                const tickets = ticketsForBooking.filter(
                    (ticket) => ticketBoardingBlock(ticket.id, card) !== 'unlisted',
                );
                if (card === null || (tickets.length === 0 && !isControlPanelTripFinished(card.voyage))) {
                    throw new Error(t('programsControl.checkInNoLongerListed'));
                }
                await boardTickets({ card, bookingId, tickets });
            },
            {
                successMessage: t('programsControl.checkInSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        ).finally(() => ticketsForBooking.forEach((ticket) => boardingTicketIds.delete(ticket.id)));
    }

    return { boardTickets, checkInBooking };
}
