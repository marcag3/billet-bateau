import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import type { VoyageOutput } from '../powersync/voyages.collection';
import {
    tripCancellationScope,
    tripRestorationScope,
    type CancellationScope,
} from '../utilities/cancellation-scope';
import { formatDepartureParts } from '../utilities/program-timezone-datetime';
import { useConfirmDialog, type ConfirmDialogOptions } from './useConfirmDialog';

type OnOk = ConfirmDialogOptions['onOk'];

export type BookingScope = { name: string; ticketCount: number; departure: string };

/** Confirmations that say how many bookings and tickets an action reaches, and who gets an email. */
export function useCancellationDialogs() {
    const { collections } = getAppPowerSyncContext();
    const { t, locale } = useI18n();
    const { confirm } = useConfirmDialog();

    function tripLabel(trip: TripWithRelationsRow, timezone: string): string {
        const { date, time } = formatDepartureParts(
            String(trip.scheduled_departure_at ?? ''),
            timezone,
            String(locale.value),
        );
        return `${date}, ${time} · ${trip.product_name ?? trip.boatTypeName ?? '—'}`;
    }

    function scopeInput(trip: TripWithRelationsRow) {
        return {
            tripId: String(trip.id),
            bookings: collections.bookings.value?.toArray ?? [],
            tickets: collections.booking_tickets.value?.toArray ?? [],
            nowMs: Date.now(),
        };
    }

    function ticketsLabel(count: number): string {
        return t('programsControl.ticketCount', { count }, count);
    }

    function emailLines({ bookings, emails }: CancellationScope): string[] {
        const withoutEmail = bookings - emails;
        return [
            ...(emails > 0 ? [t('programsControl.emailsToSend', { count: emails }, emails)] : []),
            ...(withoutEmail > 0
                ? [t('programsControl.bookingsWithoutEmail', { count: withoutEmail }, withoutEmail)]
                : []),
        ];
    }

    /** Cancelling or deleting a departure takes everyone off its manifest. */
    function manifestLines(boardedCount: number): string[] {
        return boardedCount > 0
            ? [t('programsControl.leavesManifest', { count: boardedCount }, boardedCount)]
            : [];
    }

    function confirmCancelTrip(input: {
        trip: TripWithRelationsRow;
        voyage: VoyageOutput | null;
        timezone: string;
        onOk: OnOk;
    }): void {
        const scope = tripCancellationScope(scopeInput(input.trip));
        const boardedCount = (collections.passengers.value?.toArray ?? []).filter(
            (passenger) => input.voyage != null && passenger.voyage_id === input.voyage.id,
        ).length;
        confirm({
            title: t('programsControl.cancelTripConfirmTitle'),
            message: [
                tripLabel(input.trip, input.timezone),
                t(
                    'programsControl.cancelTripBookings',
                    { count: scope.bookings, tickets: ticketsLabel(scope.tickets) },
                    scope.bookings,
                ),
                ...manifestLines(boardedCount),
                ...emailLines(scope),
            ],
            okLabel: t('programsControl.cancelTrip'),
            cancelLabel: t('programsControl.keepTrip'),
            isDestructive: true,
            onOk: input.onOk,
        });
    }

    function confirmUncancelTrip(input: {
        trip: TripWithRelationsRow;
        voyage: VoyageOutput;
        timezone: string;
        onOk: OnOk;
    }): void {
        const scope = tripRestorationScope({
            ...scopeInput(input.trip),
            voyageId: String(input.voyage.id),
        });
        confirm({
            title: t('programsControl.uncancelTripConfirmTitle'),
            message: [
                tripLabel(input.trip, input.timezone),
                t(
                    'programsControl.uncancelTripBookings',
                    { count: scope.bookings, tickets: ticketsLabel(scope.tickets) },
                    scope.bookings,
                ),
                ...emailLines(scope),
            ],
            okLabel: t('programsControl.uncancelTrip'),
            cancelLabel: t('programsControl.keepCancelled'),
            isDestructive: false,
            onOk: input.onOk,
        });
    }

    /** « Marie · 2 billets · 14 h » */
    function bookingLabel({ name, ticketCount, departure }: BookingScope): string {
        return [name, ticketsLabel(ticketCount), departure].join(' · ');
    }

    /** The server sends no email when staff cancel a booking. */
    function confirmCancelBooking(input: BookingScope & { onOk: OnOk }): void {
        confirm({
            title: t('programsControlAdmin.cancelBookingTitle'),
            message: [
                bookingLabel(input),
                t('programsControl.cancelsWholeBooking'),
                t('programsControl.noEmailToGuest'),
            ],
            okLabel: t('programsControlAdmin.cancelBooking'),
            cancelLabel: t('programsControlAdmin.keepBooking'),
            isDestructive: true,
            onOk: input.onOk,
        });
    }

    function confirmDeleteVoyage(input: { passengerCount: number; onOk: OnOk }): void {
        confirm({
            title: t('programsControlAdmin.deleteVoyageTitle'),
            message: [
                ...manifestLines(input.passengerCount),
                t('programsControlAdmin.deleteVoyageMessage'),
            ],
            okLabel: t('common.delete'),
            cancelLabel: t('common.keep'),
            isDestructive: true,
            onOk: input.onOk,
        });
    }

    return { bookingLabel, confirmCancelTrip, confirmUncancelTrip, confirmCancelBooking, confirmDeleteVoyage };
}
