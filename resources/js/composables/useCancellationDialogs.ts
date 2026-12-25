import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import type { VoyageOutput } from '../powersync/voyages.collection';
import {
    tripCancellationScope,
    tripRestorationScope,
    type CancellationScope,
} from '../utilities/cancellation-scope';
import { bookingCancellationEmail, tripRescheduleScope, type GuestEmailRows } from '../utilities/guest-email-scope';
import { plannedDepartureTimes } from '../utilities/control-panel-day-board';
import { formatDepartureParts } from '../utilities/program-timezone-datetime';
import { useConfirmDialog, type ConfirmDialogOptions } from './useConfirmDialog';

/** `Voyage::CANCELLATION_REASON_MAX_LENGTH` on the server, which refuses a longer one. */
const CANCELLATION_REASON_MAX_LENGTH = 150;

type OnOk = ConfirmDialogOptions['onOk'];

export type BookingScope = { bookingId: string; name: string; ticketCount: number; departure: string };

/** Confirmations that say how many bookings and tickets an action reaches, and who gets an email. */
export function useCancellationDialogs() {
    const { collections } = getAppPowerSyncContext();
    const { t, locale } = useI18n();
    const { confirm } = useConfirmDialog();

    function departureLabel(iso: string, timezone: string): string {
        const { date, time } = formatDepartureParts(iso, timezone, String(locale.value));
        return `${date}, ${time}`;
    }

    function tripLabel(trip: TripWithRelationsRow, timezone: string): string {
        const departure = departureLabel(String(trip.scheduled_departure_at ?? ''), timezone);
        return `${departure} · ${trip.product_name ?? trip.boatTypeName ?? '—'}`;
    }

    /** Nothing when the departure is planned at the time of the trip. */
    function plannedDepartureLines(trip: TripWithRelationsRow, voyage: VoyageOutput | null, timezone: string): string[] {
        const planned = plannedDepartureTimes(trip, voyage, timezone, String(locale.value));
        return planned === null ? [] : [t('programsControl.plannedDeparture', { time: planned.spoken })];
    }

    function scopeInput(trip: TripWithRelationsRow) {
        return {
            tripId: String(trip.id),
            bookings: collections.bookings.value?.toArray ?? [],
            tickets: collections.booking_tickets.value?.toArray ?? [],
            nowMs: Date.now(),
        };
    }

    /** Waits for the rows: the page may show none of these collections, and they load on demand. */
    async function guestEmailRows(): Promise<GuestEmailRows> {
        const [bookings, voyages, checkIns, passengers] = await Promise.all([
            collections.bookings.value?.toArrayWhenReady() ?? [],
            collections.voyages.value?.toArrayWhenReady() ?? [],
            collections.check_ins.value?.toArrayWhenReady() ?? [],
            collections.passengers.value?.toArrayWhenReady() ?? [],
        ]);
        return { bookings, voyages, checkIns, passengers };
    }

    function ticketsLabel(count: number): string {
        return t('programsControl.ticketCount', { count }, count);
    }

    function emailLines({ bookings, emails }: Pick<CancellationScope, 'bookings' | 'emails'>): string[] {
        const withoutEmail = bookings - emails;
        return [
            ...(emails > 0 ? [t('programsControl.emailsToSend', { count: emails }, emails)] : []),
            ...(withoutEmail > 0
                ? [t('programsControl.bookingsWithoutEmail', { count: withoutEmail }, withoutEmail)]
                : []),
        ];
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
                ...plannedDepartureLines(input.trip, input.voyage, input.timezone),
                t(
                    'programsControl.cancelTripBookings',
                    { count: scope.bookings, tickets: ticketsLabel(scope.tickets) },
                    scope.bookings,
                ),
                ...(boardedCount > 0
                    ? [t('programsControl.staysOnManifest', { count: boardedCount }, boardedCount)]
                    : []),
                ...emailLines(scope),
            ],
            okLabel: t('programsControl.cancelTrip'),
            cancelLabel: t('programsControl.keepTrip'),
            isDestructive: true,
            // Even without a booking: this device may not know yet those that the server will cancel.
            textField: {
                label: t('programsControl.cancellationReason'),
                hint: t('programsControl.cancellationReasonHint'),
                maxLength: CANCELLATION_REASON_MAX_LENGTH,
            },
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
                ...plannedDepartureLines(input.trip, input.voyage, input.timezone),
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

    /** Resolves to whether to save the new time. Asks only when a guest has to know. */
    async function confirmReschedule(input: {
        trip: TripWithRelationsRow;
        departureAt: string;
        timezone: string;
    }): Promise<boolean> {
        const scope = tripRescheduleScope(
            { tripId: String(input.trip.id), departureAt: input.departureAt, nowMs: Date.now() },
            await guestEmailRows(),
        );
        if (scope.bookings === 0) {
            return true;
        }
        return new Promise((resolve) => {
            confirm({
                title: t('tripsList.rescheduleConfirmTitle'),
                message: [
                    tripLabel(input.trip, input.timezone),
                    t('tripsList.rescheduleNewDeparture', {
                        departure: departureLabel(input.departureAt, input.timezone),
                    }),
                    ...emailLines(scope),
                ],
                okLabel: t('tripsList.reschedule'),
                cancelLabel: t('tripsList.keepEditing'),
                isDestructive: false,
                startsOnCancel: true,
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        });
    }

    /** @param departure Names the trip, when the page shows several. */
    function confirmRevertDeparture(input: { departure?: string; onOk: OnOk }): void {
        confirm({
            title: t('programsControlAdmin.revertDepartTitle'),
            message: [
                ...(input.departure === undefined ? [] : [input.departure]),
                t('programsControlAdmin.revertDepartMessage'),
            ],
            okLabel: t('programsControlAdmin.revertDepart'),
            cancelLabel: t('programsControlAdmin.keepDepart'),
            isDestructive: true,
            onOk: input.onOk,
        });
    }

    /** « Marie · 2 billets · 14 h » */
    function bookingLabel({ name, ticketCount, departure }: BookingScope): string {
        return [name, ticketsLabel(ticketCount), departure].join(' · ');
    }

    async function confirmCancelBooking(input: BookingScope & { onOk: OnOk }): Promise<void> {
        const [trips, rows] = await Promise.all([collections.trips.value?.toArrayWhenReady() ?? [], guestEmailRows()]);
        const email = bookingCancellationEmail({ ...input, trips, nowMs: Date.now() }, rows);
        confirm({
            title: t('programsControlAdmin.cancelBookingTitle'),
            message: [
                bookingLabel(input),
                t('programsControl.cancelsWholeBooking'),
                {
                    sent: t('programsControl.emailsToSend', { count: 1 }, 1),
                    guestToTell: t('programsControl.noEmailToGuest'),
                    nothingToTell: t('programsControl.noEmail'),
                }[email],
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
                ...(input.passengerCount > 0
                    ? [t('programsControl.leavesManifest', { count: input.passengerCount }, input.passengerCount)]
                    : []),
                t('programsControlAdmin.deleteVoyageMessage'),
            ],
            okLabel: t('common.delete'),
            cancelLabel: t('common.keep'),
            isDestructive: true,
            onOk: input.onOk,
        });
    }

    return {
        bookingLabel,
        confirmCancelTrip,
        confirmUncancelTrip,
        confirmReschedule,
        confirmRevertDeparture,
        confirmCancelBooking,
        confirmDeleteVoyage,
    };
}
