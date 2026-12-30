import { onScopeDispose } from 'vue';
import { useI18n } from 'vue-i18n';
import { readyCollection } from '../powersync/local-writes';
import { waitForProgramLoad } from '../powersync/program-load-state';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import type { VoyageOutput } from '../powersync/voyages.collection';
import {
    tripCancellationScope,
    tripRestorationScope,
    type CancellationScope,
} from '../utilities/cancellation-scope';
import { bookingCancellationEmail, tripRescheduleScope, type GuestEmailRows } from '../utilities/guest-email-scope';
import { boardedPeople } from '../utilities/boarded-people';
import { bookingActionBlock, bookingSituation, isBookingCancelled } from '../utilities/booking-actions';
import { bookingConfirmationState } from '../utilities/booking-confirmation';
import { plannedDepartureTimes } from '../utilities/control-panel-day-board';
import { formatDepartureParts, toIsoOrNull, toTimezoneDateYmd } from '../utilities/program-timezone-datetime';
import { currentVoyageByTripId, isBeforeDeparture, isTripDayOver, isTripFinished, voyageActionBlock } from '../utilities/trip-voyage';
import { useConfirmDialog, type ConfirmDialogOptions } from './useConfirmDialog';
import { useNotifyErrorFromCatch } from './useNotifyErrorFromCatch';

/** `Voyage::CANCELLATION_REASON_MAX_LENGTH` on the server, which refuses a longer one. */
const CANCELLATION_REASON_MAX_LENGTH = 150;

type OnOk = () => void | Promise<unknown>;

type TripAndVoyage = { trip: TripWithRelationsRow; voyage: VoyageOutput | null };

type TripActionInput<Act> = {
    /** Read after the wait for the rows, during which another device may change the trip. Null when it is gone. */
    currentTrip: () => TripAndVoyage | null | Promise<TripAndVoyage | null>;
    timezone: string;
    onOk: Act;
};

export type BookingScope = { bookingId: string; name: string; ticketCount: number; departure: string };

/** Confirmations that say how many bookings and tickets an action reaches, and who gets an email. */
export function useCancellationDialogs() {
    const { t, locale } = useI18n();
    const { confirm } = useConfirmDialog();
    const { notifyError } = useNotifyErrorFromCatch();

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

    let lastClick = 0;
    let isDialogOpen = false;

    // Once the page is left, nothing may open over the next one.
    onScopeDispose(() => {
        lastClick++;
    });

    /** Waits for the rows: a collection that no page has used for 5 minutes is emptied, and loads again here. */
    async function tripRows() {
        const [bookings, tickets, passengers] = await Promise.all([
            readyCollection('bookings').toArrayWhenReady(),
            readyCollection('booking_tickets').toArrayWhenReady(),
            readyCollection('passengers').toArrayWhenReady(),
        ]);
        return { bookings, tickets, passengers };
    }

    /**
     * Opens a single dialog, however many clicks. The last click replaces those still waiting for the rows, so
     * a wait that never ends does not block the button.
     *
     * @param dialogOf Gives the key of the text that says why not when the action is no longer possible.
     */
    async function confirmWithRows<Rows>(
        load: () => Promise<Rows>,
        dialogOf: (rows: Rows) => string | ConfirmDialogOptions,
    ): Promise<void> {
        const click = ++lastClick;
        let rows;
        try {
            rows = await load();
        } catch (error) {
            notifyError(error, t('programsControl.errorGeneric'));
            return;
        }
        if (click !== lastClick || isDialogOpen) {
            return;
        }

        const dialog = dialogOf(rows);
        if (typeof dialog === 'string') {
            notifyError(null, t(dialog));
            return;
        }
        isDialogOpen = true;
        confirm({
            ...dialog,
            onClose: () => {
                isDialogOpen = false;
                dialog.onClose?.();
            },
        });
    }

    function confirmTripAction(
        input: TripActionInput<unknown>,
        action: {
            /** Key of the text that says why not, null when it is possible. */
            block: (current: TripAndVoyage) => string | null;
            /** Same, when the trip is gone. */
            goneBlock: string;
            dialog: (
                current: TripAndVoyage,
                rows: Awaited<ReturnType<typeof tripRows>>,
            ) => ConfirmDialogOptions;
        },
    ): Promise<void> {
        const load = async () => {
            const rows = await tripRows();
            return { rows, current: await input.currentTrip() };
        };
        return confirmWithRows(load, ({ rows, current }) => {
            if (current === null) {
                return action.goneBlock;
            }
            return action.block(current) ?? action.dialog(current, rows);
        });
    }

    /** Waits for the rows, for the same reason as `tripRows()`. */
    async function guestEmailRows() {
        const [bookings, voyages, passengers] = await Promise.all([
            readyCollection('bookings').toArrayWhenReady(),
            readyCollection('voyages').toArrayWhenReady(),
            readyCollection('passengers').toArrayWhenReady(),
        ]);
        return { bookings, voyages, passengers } satisfies GuestEmailRows;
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

    /** @param input.onOk Gets the reason, and returns whether the question can close. */
    function confirmCancelTrip(input: TripActionInput<(reason: string) => Promise<boolean>>): Promise<void> {
        return confirmTripAction(input, {
            block: ({ voyage }) => voyageActionBlock(voyage, 'cancel'),
            goneBlock: 'programsControl.cancelTripBlocked',
            dialog: ({ trip, voyage }, { bookings, tickets, passengers }) => {
                const scope = tripCancellationScope({ tripId: trip.id, bookings, tickets, nowMs: Date.now() });
                const boardedCount = boardedPeople(
                    passengers.filter((passenger) => voyage != null && passenger.voyage_id === voyage.id),
                ).length;
                return {
                    title: t('programsControl.cancelTripConfirmTitle'),
                    message: [
                        tripLabel(trip, input.timezone),
                        ...plannedDepartureLines(trip, voyage, input.timezone),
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
                };
            },
        });
    }

    function confirmUncancelTrip(input: TripActionInput<OnOk>): Promise<void> {
        return confirmTripAction(input, {
            block: ({ trip, voyage }) =>
                voyageActionBlock(voyage, 'uncancel', { trip, timezone: input.timezone, nowMs: Date.now() }),
            goneBlock: 'programsControl.uncancelTripBlocked',
            dialog: ({ trip, voyage }, { bookings, tickets }) => {
                const scope = tripRestorationScope({
                    tripId: trip.id,
                    voyageId: voyage!.id, // It is cancelled, so it exists.
                    bookings,
                    tickets,
                    nowMs: Date.now(),
                });
                return {
                    title: t('programsControl.uncancelTripConfirmTitle'),
                    message: [
                        tripLabel(trip, input.timezone),
                        ...plannedDepartureLines(trip, voyage, input.timezone),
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
                };
            },
        });
    }

    /** Resolves to whether to save the new time, and whether staff read that emails would leave. Asks only when a guest has to know. */
    async function confirmReschedule(input: {
        trip: TripWithRelationsRow;
        departureAt: string;
        timezone: string;
    }): Promise<{ isConfirmed: boolean; isEmailAnnounced: boolean }> {
        const scope = tripRescheduleScope(
            { tripId: String(input.trip.id), departureAt: input.departureAt, nowMs: Date.now() },
            await guestEmailRows(),
        );
        if (scope.bookings === 0) {
            return { isConfirmed: true, isEmailAnnounced: false };
        }
        const isEmailAnnounced = scope.emails > 0;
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
                onOk: () => resolve({ isConfirmed: true, isEmailAnnounced }),
                onCancel: () => resolve({ isConfirmed: false, isEmailAnnounced }),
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

    function confirmCancelBooking(
        input: BookingScope & { onOk: (announced: { isEmailAnnounced: boolean }) => ReturnType<OnOk> },
    ): Promise<void> {
        const load = async () => {
            const [trips, tickets, rows] = await Promise.all([
                readyCollection('trips').toArrayWhenReady(),
                readyCollection('booking_tickets').toArrayWhenReady(),
                guestEmailRows(),
            ]);
            return { trips, tickets, rows };
        };
        return confirmWithRows(load, ({ trips, tickets, rows }) => {
            const situation = bookingSituation(input.bookingId, { ...rows, tickets });
            const block =
                situation === null ? 'programsControlAdmin.bookingNotFound' : bookingActionBlock(situation, 'cancel');
            if (block !== null) {
                return block;
            }
            const email = bookingCancellationEmail({ ...input, trips, nowMs: Date.now() }, rows);
            return {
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
                onOk: () => input.onOk({ isEmailAnnounced: email === 'sent' }),
            };
        });
    }

    /** With a booking, the guest is expected again, or absent once the trip has left. */
    function confirmRemovePassenger(input: { name: string; hasBooking: boolean; onOk: OnOk }): void {
        const { name, onOk } = input;
        if (input.hasBooking) {
            confirm({
                title: t('programsControl.undoCheckIn'),
                message: t('programsControl.undoCheckInConfirm', { name, count: 1 }, 1),
                okLabel: t('programsControl.undoCheckIn'),
                cancelLabel: t('programsControl.keepCheckIn'),
                isDestructive: true,
                onOk,
            });
            return;
        }
        confirm({
            title: t('programsControl.removePassengerTitle'),
            message: t('programsControl.removePassengerConfirm', { name }),
            okLabel: t('programsControl.removePassenger'),
            cancelLabel: t('common.keep'),
            isDestructive: true,
            onOk,
        });
    }

    /** @param input.onOk Gets the ids of the boardings that the dialog counts: more may arrive while it is open. */
    function confirmDeleteVoyage(input: {
        voyageId: string;
        onOk: (seenPassengerIds: string[]) => ReturnType<OnOk>;
    }): Promise<void> {
        return confirmWithRows(tripRows, ({ passengers }) => {
            const seen = passengers.filter(({ voyage_id }) => voyage_id === input.voyageId);
            const count = boardedPeople(seen).length;
            return {
                title: t('programsControlAdmin.deleteVoyageTitle'),
                message: [
                    ...(count > 0 ? [t('programsControl.leavesManifest', { count }, count)] : []),
                    t('programsControlAdmin.deleteVoyageMessage'),
                ],
                okLabel: t('common.delete'),
                cancelLabel: t('common.keep'),
                isDestructive: true,
                onOk: () => input.onOk(seen.map(({ id }) => id)),
            };
        });
    }

    /** The departures not over yet with someone on board, earliest first. The server refuses to delete their program. */
    async function departuresOnBoard(programId: string) {
        const [voyages, trips, passengers] = await Promise.all([
            readyCollection('voyages').toArrayWhenReady(),
            readyCollection('trips').toArrayWhenReady(),
            readyCollection('passengers').toArrayWhenReady(),
        ]);
        const boardedIds = new Set(passengers.map(({ voyage_id }) => voyage_id));
        return voyages
            .filter((voyage) => voyage.program_id === programId && !isTripFinished(voyage) && boardedIds.has(voyage.id))
            .map((voyage) => {
                const trip = trips.find(({ id }) => id === voyage.trip_id);
                const plannedAt = toIsoOrNull(trip?.scheduled_departure_at ?? voyage.scheduled_departure_at);
                return { plannedAt, departureAt: plannedAt ?? toIsoOrNull(voyage.started_at) ?? '' };
            })
            .sort((a, b) => a.departureAt.localeCompare(b.departureAt));
    }

    /**
     * When the guests of each booking still to come leave, earliest first: the server refuses to delete their program,
     * which would not tell them. Same rule as `ApplyProgramPowerSyncCrudAction::assertNobodyExpected()`.
     */
    async function upcomingDepartures(programId: string, timezone: string): Promise<string[]> {
        const [bookings, voyages, trips] = await Promise.all([
            readyCollection('bookings').toArrayWhenReady(),
            readyCollection('voyages').toArrayWhenReady(),
            readyCollection('trips').toArrayWhenReady(),
        ]);
        const nowMs = Date.now();
        const voyageByTripId = currentVoyageByTripId(voyages);
        const departureByTripId = new Map(
            trips
                .filter(
                    (trip) =>
                        isBeforeDeparture(voyageByTripId.get(trip.id) ?? null) && !isTripDayOver(trip, timezone, nowMs),
                )
                .map((trip) => [trip.id, toIsoOrNull(trip.scheduled_departure_at)]),
        );
        return bookings
            .filter(
                (booking) =>
                    booking.program_id === programId &&
                    !isBookingCancelled(booking.deleted_at) &&
                    bookingConfirmationState(booking.confirmation_expires_at, nowMs) !== 'expired',
            )
            .map((booking) => departureByTripId.get(booking.trip_id ?? '') ?? null)
            .filter((departureAt) => departureAt !== null)
            .sort();
    }

    /**
     * @param input.onOpenVoyages Gets the day that lists the departure, null when only the list of all dates does.
     * @param input.onOpenTrips Gets the day of the first trip to cancel.
     */
    function confirmDeleteProgram(input: {
        program: { id: string; name: string };
        timezone: string;
        onOk: OnOk;
        onOpenVoyages: (dateYmd: string | null) => void;
        onOpenTrips: (dateYmd: string | null) => void;
    }): Promise<void> {
        const { program, timezone } = input;
        const load = async () => {
            await waitForProgramLoad();
            return {
                departures: await departuresOnBoard(program.id),
                upcoming: await upcomingDepartures(program.id, timezone),
            };
        };
        return confirmWithRows(
            load,
            ({ departures, upcoming }) => {
                const [first] = departures;
                const [nextAt] = upcoming;
                if (first === undefined && nextAt !== undefined) {
                    const { length: count } = upcoming;
                    const departure = departureLabel(nextAt, timezone);
                    return {
                        title: t('programsEdit.deleteBlockedByBookingsTitle'),
                        message: t('programsEdit.deleteBlockedByBookingsMessage', { count, departure }, count),
                        okLabel: t('programsEdit.openTrips'),
                        cancelLabel: t('common.close'),
                        isDestructive: false,
                        onOk: () => input.onOpenTrips(toTimezoneDateYmd(nextAt, timezone)),
                    };
                }
                if (first === undefined) {
                    return {
                        title: t('programsEdit.deleteConfirmTitle'),
                        message: t('programsEdit.deleteConfirmMessage', { name: program.name }),
                        okLabel: t('common.delete'),
                        cancelLabel: t('common.keep'),
                        isDestructive: true,
                        onOk: input.onOk,
                    };
                }
                const { length: count } = departures;
                const departure = departureLabel(first.departureAt, timezone);
                return {
                    title: t('programsEdit.deleteBlockedTitle'),
                    message: t('programsEdit.deleteBlockedMessage', { count, departure }, count),
                    okLabel: t('programsEdit.openVoyages'),
                    cancelLabel: t('common.close'),
                    isDestructive: false,
                    onOk: () => input.onOpenVoyages(first.plannedAt && toTimezoneDateYmd(first.plannedAt, timezone)),
                };
            },
        );
    }

    return {
        bookingLabel,
        confirmCancelTrip,
        confirmUncancelTrip,
        confirmReschedule,
        confirmRevertDeparture,
        confirmCancelBooking,
        confirmRemovePassenger,
        confirmDeleteVoyage,
        confirmDeleteProgram,
    };
}
