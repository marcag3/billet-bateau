import { useI18n } from 'vue-i18n';
import { ulid } from 'ulid';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import type { VoyageOutput } from '../powersync/voyages.collection';
import { useBookingAdminCrud } from './useBookingAdminCrud';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';
import { findTripVoyage, newTripVoyageId } from '../utilities/trip-voyage';
import type { ControlPanelTripCardModel } from './useControlPanelDayBoard';
import { isControlPanelTripFinished } from '../utilities/control-panel-day-board';
import {
    boardingExceedsCapacity,
    type ControlPanelBookingTicketRow,
} from '../utilities/control-panel-manifest';

export function useControlPanelCheckIn() {
    const powersync = getAppPowerSyncContext();
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();
    const { confirmBooking } = useBookingAdminCrud();

    /** Boards the given tickets. The rest of the booking stays pending (absent after departure). */
    async function checkInBooking(input: {
        card: ControlPanelTripCardModel;
        bookingId: string;
        tickets: ControlPanelBookingTicketRow[];
    }): Promise<void> {
        const bookingId = input.bookingId.trim();
        if (bookingId.length === 0) {
            return;
        }

        const ticketsForBooking = input.tickets.filter(
            (ticket) => String(ticket.booking_id).trim() === bookingId,
        );

        if (ticketsForBooking.length === 0) {
            return;
        }

        await runWithNotify(
            async () => {
                const voyagesCol = powersync.collections.voyages.value;
                const checkInsCol = powersync.collections.check_ins.value;
                const passengersCol = powersync.collections.passengers.value;

                if (!voyagesCol || !checkInsCol || !passengersCol) {
                    throw new Error('Collections not ready.');
                }

                const trip = input.card.trip;
                const tripId = String(trip.id);
                // Another device may have created it while the dialog was open.
                const voyages = liveQueryRows<VoyageOutput>(voyagesCol.toArray);
                const voyage = findTripVoyage(voyages, tripId) ?? input.card.voyage;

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

                if (boardingExceedsCapacity(input.card, ticketsForBooking, trip.capacity)) {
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

                const existingCheckIn = checkInsCol.toArray.find(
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

                for (const ticket of ticketsForBooking) {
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
                if (ticketsForBooking.some((ticket) => ticket.awaiting_confirmation)) {
                    await confirmBooking(bookingId);
                }

                void powersync.refreshOutboxSnapshot();
            },
            {
                successMessage: t('programsControl.checkInSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return { checkInBooking };
}
