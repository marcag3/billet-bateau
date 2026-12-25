import { useForm } from 'vee-validate';
import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQuasar } from 'quasar';
import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import {
    createBookingEditFormSchema,
    type BookingEditFormValues,
    type BookingTicketRowValues,
} from '../models/bookings/bookings.validation';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
import { DEFAULT_COUNTRY_CODE } from './useCountryOptions';
import { useCurrentTime } from './useCurrentTime';
import { useTripCardRows } from './useTripCardRows';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import {
    bookingTicketDisplayName,
    mapControlPanelTripCardRow,
    seatsTakenByTripId,
} from '../powersync/control-panel-queries';
import { liveQueryRows } from '../powersync/live-query-casts';
import type { BookingOutput } from '../powersync/bookings.collection';
import type { BookingTicketOutput } from '../powersync/booking-tickets.collection';
import type { PassengerOutput } from '../powersync/passengers.collection';
import type { TicketTypeOutput } from '../powersync/ticket-types.collection';
import { useBookingAdminCrud, isBookingCancelled } from './useBookingAdminCrud';
import { useBookingCustomAnswers } from './useBookingCustomAnswers';
import { useProgramTripSelectOptions } from './useProgramTripSelectOptions';
import { useCancellationDialogs, type BookingScope } from './useCancellationDialogs';
import { useConfirmDialog } from './useConfirmDialog';
import { useControlBookingCheckIn } from './useControlBookingCheckIn';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';
import { useNotifyErrorFromCatch } from './useNotifyErrorFromCatch';
import { tripHasCapacityForBookingMove } from '../utilities/booking-admin-validation';
import { isSeatReleased } from '../utilities/booking-attendance';
import { bookingConfirmationState } from '../utilities/booking-confirmation';
import type { BookingDisplayStatus } from '../utilities/booking-display-status';
import { controlPanelProductTitle } from '../utilities/control-panel-day-board';
import { distinctNames, manifestPersonMark, type ManifestMark } from '../utilities/control-panel-manifest';
import {
    parseBookingTicketCustomFields,
    parseProgramBookingQuestions,
} from '../utilities/program-booking-questions';
import { formatDepartureParts, formatSpokenTime } from '../utilities/program-timezone-datetime';
import { seatsFreeLabel } from '../utilities/seat-labels';
import { formatTicketTypePrice } from '../utilities/ticket-type-display';
import { parseTripTicketConstraints } from '../utilities/trip-ticket-constraints';
import type { TripWithRelationsRow } from '../powersync/joined-queries';

const FIELDS = ['tripId', 'contact_name', 'contact_email', 'contact_phone'] as const;

/** A ticket of the booking, named and marked like on the trip card. */
export type BookingTicketLine = {
    ticket: BookingTicketOutput;
    name: string;
    typeTitle: string;
    mark: ManifestMark | null;
};

function countByType(ticketTypeIds: (string | null)[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const id of ticketTypeIds) {
        if (id) {
            counts[id] = (counts[id] ?? 0) + 1;
        }
    }
    return counts;
}

/**
 * Control-panel booking edit state: booking/ticket/check-in live queries, vee-validate
 * booking form, trip move capacity checks, and booking/ticket CRUD actions.
 *
 * A sync changes the fields that staff did not touch, and leaves the others as they were typed.
 */
export function useControlBookingEditForm(
    bookingIdSource: MaybeRefOrGetter<string>,
    { onInvalid, onDeleted }: {
        /** The form was refused: a field shows why. */
        onInvalid: () => void;
        onDeleted: () => void;
    },
) {
    const powersync = getAppPowerSyncContext();
    const { t, locale } = useI18n();
    const $q = useQuasar();
    const { confirm } = useConfirmDialog();
    const { bookingLabel, confirmCancelBooking: openCancelBookingDialog } = useCancellationDialogs();
    const { notifyError } = useNotifyErrorFromCatch();
    const { runWithNotify } = useNotifyAsyncAction();
    const {
        updateBooking,
        confirmBooking,
        cancelBooking,
        deleteBooking,
        insertBookingTicket,
        updateBookingTicket,
        clearSeatReleases,
        removeBookingTicket,
    } = useBookingAdminCrud();

    const isDeleting = ref(false);
    const isCancelling = ref(false);
    const isRestoring = ref(false);
    const isConfirming = ref(false);
    const isDeleted = ref(false);

    const ticketDialogOpen = ref(false);
    const isSavingTicket = ref(false);
    /** Null while the dialog adds a ticket. */
    const editedTicketId = ref<string | null>(null);
    const ticketInitialValues = ref<BookingTicketRowValues>({
        ticketTypeId: '',
        name: '',
        email: '',
        country: DEFAULT_COUNTRY_CODE,
    });

    const bookingId = computed(() => String(toValue(bookingIdSource) ?? '').trim());

    const schema = createBookingEditFormSchema(t, () => String(currentBooking.value?.contact_phone ?? ''));
    const { handleSubmit, defineField, isSubmitting, resetForm, setFieldValue, values: formValues } =
        useForm<BookingEditFormValues>({
            validationSchema: schema,
            initialValues: {
                tripId: '',
                contact_name: '',
                contact_email: '',
                contact_phone: '',
            },
        });

    const quasarField = createQuasarFieldBinder(defineField);
    const [tripId, tripIdProps] = quasarField('tripId');
    const [contactName, contactNameProps] = quasarField('contact_name');
    const [contactEmail, contactEmailProps] = quasarField('contact_email');
    const [contactPhone, contactPhoneProps] = quasarField('contact_phone');

    const { data: programRaw } = useLiveQuery(
        (qb) => {
            const col = powersync.collections.programs.value;
            const pid = powersync.activeProgramIdRef.value.trim();
            if (!col || pid.length === 0) {
                return undefined;
            }
            return qb
                .from({ p: col })
                .where(({ p }) => eq(p.id, pid))
                .select(({ p }) => ({ booking_questions: p.booking_questions }));
        },
        [powersync.collections.programs, powersync.activeProgramIdRef],
    );

    const bookingQuestions = computed(() =>
        parseProgramBookingQuestions(
            liveQueryRows<{ booking_questions: unknown }>(programRaw.value)[0]?.booking_questions,
        ),
    );

    const { data: bookingRaw } = useLiveQuery(
        (qb) => {
            const col = powersync.collections.bookings.value;
            const id = bookingId.value.trim();
            if (!col || id.length === 0) {
                return undefined;
            }
            return qb.from({ b: col }).where(({ b }) => eq(b.id, id));
        },
        [powersync.collections.bookings, bookingId],
    );

    const currentBooking = computed(() => {
        const rows = liveQueryRows<BookingOutput>(bookingRaw.value);
        return rows[0] ?? null;
    });

    const { tripRows, programTimezone } = useProgramTripSelectOptions({
        onlyScheduledOrBoardingTrips: true,
        alwaysIncludeTripIds: computed(() => {
            const id = String(currentBooking.value?.trip_id ?? '').trim();
            return id.length > 0 ? [id] : [];
        }),
    });

    const isCancelled = computed(() => isBookingCancelled(currentBooking.value?.deleted_at));

    const isCancelledByTrip = computed(() => {
        const voyageId = String(currentBooking.value?.cancelled_by_voyage_id ?? '').trim();
        return isCancelled.value && voyageId.length > 0;
    });

    const showNotFound = computed(
        () => bookingId.value.length > 0 && bookingRaw.value != null && currentBooking.value == null,
    );

    const { data: ticketsRaw } = useLiveQuery(
        (qb) => {
            const col = powersync.collections.booking_tickets.value;
            const id = bookingId.value.trim();
            if (!col || id.length === 0) {
                return undefined;
            }
            return qb.from({ bt: col }).where(({ bt }) => eq(bt.booking_id, id));
        },
        [powersync.collections.booking_tickets, bookingId],
    );

    /** In the order in which they were created, like on the trip card. */
    const tickets = computed(() =>
        [...liveQueryRows<BookingTicketOutput>(ticketsRaw.value)].sort((a, b) =>
            a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
        ),
    );

    const savedAnswers = computed(() => parseBookingTicketCustomFields(tickets.value[0]?.custom_fields));

    const { customAnswers, answerValidation, hasChangedAnswers, resetCustomAnswers } =
        useBookingCustomAnswers(bookingQuestions, savedAnswers);
    const showsAnswerErrors = ref(false);
    const customAnswerErrors = computed(() =>
        showsAnswerErrors.value ? answerValidation.value.errors : {},
    );

    const { data: passengersRaw } = useLiveQuery(
        (qb) => {
            const col = powersync.collections.passengers.value;
            const id = bookingId.value.trim();
            if (!col || id.length === 0) {
                return undefined;
            }
            return qb.from({ p: col }).where(({ p }) => eq(p.booking_id, id));
        },
        [powersync.collections.passengers, bookingId],
    );

    const passengers = computed(() => liveQueryRows<PassengerOutput>(passengersRaw.value));

    const nowMs = useCurrentTime();
    const { rows: tripCardRows } = useTripCardRows(powersync.activeProgramIdRef);
    const seatsByTripId = computed(() => seatsTakenByTripId(tripCardRows.value, nowMs.value));

    /** Card of the trip where the booking is saved: the form may hold another one. */
    const tripCard = computed(() => {
        const row = tripCardRows.value.find(({ id }) => String(id) === currentBooking.value?.trip_id);
        return row == null ? null : mapControlPanelTripCardRow(row, nowMs.value);
    });

    const contactNameSaved = computed(() => String(currentBooking.value?.contact_name ?? '').trim() || '—');

    const checkIn = useControlBookingCheckIn({
        id: bookingId,
        contactName: contactNameSaved,
        card: tripCard,
        tickets,
        passengers,
        programTimezone,
        nowMs,
    });
    const { hasBoarded, manifestEntry, undoBlockedReason } = checkIn;

    /** « 24 déc. 2026, 11 h · Rabaska » */
    const departureLabel = computed((): string => {
        const trip = tripCard.value?.trip;
        const departure = String(trip?.scheduled_departure_at ?? '').trim();
        if (trip == null || departure === '') {
            return '—';
        }
        const language = String(locale.value);
        const { date } = formatDepartureParts(departure, programTimezone.value, language);
        const time = formatSpokenTime(departure, programTimezone.value, language);

        return `${date}, ${time} · ${controlPanelProductTitle(trip)}`;
    });

    function formatTripSelectLabel(trip: TripWithRelationsRow): string {
        const product = String(trip.product_name ?? '—');
        const dep = trip.scheduled_departure_at;
        if (dep == null || String(dep).trim() === '') {
            return `— · ${product}`;
        }

        const { date, time } = formatDepartureParts(
            String(dep),
            programTimezone.value,
            String(locale.value),
        );

        return `${date} ${time} · ${product}`;
    }

    const tripChanged = computed(
        () =>
            String(tripId.value ?? '').trim() !==
            String(currentBooking.value?.trip_id ?? '').trim(),
    );

    const selectedTrip = computed(
        () =>
            tripRows.value.find(
                (trip) => String(trip.id) === String(tripId.value ?? '').trim(),
            ) ?? null,
    );

    /** Of the trip in the form, which may not be saved yet. */
    const ticketConstraints = computed(() => parseTripTicketConstraints(selectedTrip.value?.ticket_setup));

    const ticketQuantities = computed(() => countByType(tickets.value.map(({ ticket_type_id }) => ticket_type_id)));

    /** With the ticket of the open dialog, as it is there. */
    function ticketQuantitiesWith(ticketTypeId: string): Record<string, number> {
        const others = tickets.value.filter(({ id }) => id !== editedTicketId.value);
        return countByType([...others.map(({ ticket_type_id }) => ticket_type_id), ticketTypeId]);
    }

    const hasCapacityForSelectedTrip = computed(() => {
        const trip = selectedTrip.value;
        const selectedTripId = String(tripId.value ?? '').trim();

        if (trip == null) {
            return selectedTripId.length === 0;
        }

        const tripIdValue = String(trip.id);
        const activeCount = seatsByTripId.value.get(tripIdValue) ?? 0;

        return tripHasCapacityForBookingMove({
            tripCapacity: trip.capacity,
            activeBookedTicketCount: activeCount,
            // On its own trip, a restored booking only takes back the seats that were not given away.
            bookingTicketCount: tripChanged.value
                ? tickets.value.length
                : tickets.value.filter((ticket) => !isSeatReleased(ticket)).length,
        });
    });

    /** On an unchanged trip the booking already holds its seats, so saving takes none. */
    const moveExceedsCapacity = computed(
        () => tripChanged.value && !hasCapacityForSelectedTrip.value,
    );

    const canRestoreBooking = computed(
        () =>
            isCancelled.value &&
            !isCancelledByTrip.value &&
            !tripChanged.value &&
            hasCapacityForSelectedTrip.value &&
            !isSubmitting.value &&
            !isDeleting.value,
    );

    const restoreBlockedReason = computed((): string =>
        isCancelled.value &&
        !isCancelledByTrip.value &&
        !tripChanged.value &&
        !hasCapacityForSelectedTrip.value
            ? t('programsControl.capacityFull')
            : '',
    );

    const confirmationState = computed(() =>
        bookingConfirmationState(currentBooking.value?.confirmation_expires_at, nowMs.value),
    );

    const status = computed((): BookingDisplayStatus =>
        isCancelled.value ? 'cancelled' : confirmationState.value,
    );

    /** A booking on hold still has its seats; an expired one needs seats that are still free. */
    const canConfirmBooking = computed(() => {
        if (confirmationState.value !== 'expired') {
            return true;
        }
        const currentTripId = String(currentBooking.value?.trip_id ?? '').trim();
        const trip = tripRows.value.find((row) => String(row.id) === currentTripId);

        return (
            trip != null &&
            tripHasCapacityForBookingMove({
                tripCapacity: trip.capacity,
                activeBookedTicketCount: seatsByTripId.value.get(currentTripId) ?? 0,
                bookingTicketCount: tickets.value.filter((ticket) => !isSeatReleased(ticket)).length,
            })
        );
    });

    /** A guest on board stays on the manifest of their trip, so the booking cannot leave it. */
    const tripLockReason = computed((): string => {
        if (isCancelledByTrip.value) {
            return t('programsControlAdmin.lockedByTripCancellation');
        }
        return hasBoarded.value
            ? [t('programsControlAdmin.tripLockedByCheckIn'), undoBlockedReason.value].join(' ').trim()
            : '';
    });

    /** The server refuses any change to the tickets of a booking cancelled on its own. */
    const areTicketsReadOnly = isCancelled;

    const ticketsLockReason = computed((): string => {
        if (isCancelledByTrip.value) {
            return t('programsControlAdmin.lockedByTripCancellation');
        }
        if (isCancelled.value) {
            return t('programsControlAdmin.ticketsLockedByCancellation');
        }
        return hasBoarded.value
            ? [t('programsControlAdmin.ticketsLockedByCheckIn'), undoBlockedReason.value].join(' ').trim()
            : '';
    });

    /** Saving a cancelled booking books it again, on another trip. */
    const saveLockReason = computed((): string => {
        if (isCancelledByTrip.value) {
            return t('programsControlAdmin.lockedByTripCancellation');
        }
        return isCancelled.value && !tripChanged.value
            ? t('programsControlAdmin.saveLockedByCancellation')
            : '';
    });

    const tripOptions = computed(() => {
        const currentTripId = String(currentBooking.value?.trip_id ?? '').trim();
        const ticketCount = tickets.value.length;

        return tripRows.value.map((trip) => {
            const tripIdValue = String(trip.id);
            const activeCount = seatsByTripId.value.get(tripIdValue) ?? 0;
            const hasCapacity = tripHasCapacityForBookingMove({
                tripCapacity: trip.capacity,
                activeBookedTicketCount: activeCount,
                bookingTicketCount: ticketCount,
            });
            const baseLabel = formatTripSelectLabel(trip);
            const seatsLabel = seatsFreeLabel(activeCount, trip.capacity, t);
            const label = seatsLabel.length > 0 ? `${baseLabel} · ${seatsLabel}` : baseLabel;

            return {
                value: tripIdValue,
                label,
                disable: !hasCapacity && tripIdValue !== currentTripId,
            };
        });
    });

    const savedValues = computed((): BookingEditFormValues | null => {
        const booking = currentBooking.value;
        return booking == null || String(booking.id) !== bookingId.value
            ? null
            : {
                  tripId: String(booking.trip_id ?? ''),
                  contact_name: String(booking.contact_name ?? ''),
                  contact_email: String(booking.contact_email ?? ''),
                  contact_phone: String(booking.contact_phone ?? ''),
              };
    });

    function isFieldAt(field: (typeof FIELDS)[number], saved: BookingEditFormValues): boolean {
        return String(formValues[field] ?? '').trim() === String(saved[field] ?? '').trim();
    }

    /** What the fields are compared with. The booking may be missing for a moment while the data reloads. */
    let base: { bookingId: string; values: BookingEditFormValues } | null = null;

    watch(
        savedValues,
        (saved) => {
            if (saved == null) {
                return;
            }
            if (base?.bookingId !== bookingId.value) {
                resetForm({ values: saved });
                resetCustomAnswers();
                showsAnswerErrors.value = false;
            } else {
                for (const field of FIELDS) {
                    if (isFieldAt(field, base.values)) {
                        setFieldValue(field, saved[field], false);
                    }
                }
            }
            base = { bookingId: bookingId.value, values: saved };
        },
        { immediate: true },
    );

    /** Someone boarded meanwhile: saving another trip would take them away from their booking. */
    watch([tripLockReason, savedValues], ([lockReason, saved]) => {
        if (lockReason !== '' && saved != null) {
            setFieldValue('tripId', saved.tripId, false);
        }
    });

    const hasUnsavedChanges = computed(() => {
        const saved = savedValues.value;
        return (
            saved != null &&
            !isDeleted.value &&
            (hasChangedAnswers.value || FIELDS.some((field) => !isFieldAt(field, saved)))
        );
    });

    const canDeleteBooking = computed(() => tickets.value.length === 0 && !hasBoarded.value);

    const canCancelBooking = computed(
        () =>
            tickets.value.length > 0 &&
            !hasBoarded.value &&
            !isCancelled.value &&
            !isSubmitting.value &&
            !isDeleting.value &&
            !isCancelling.value &&
            !isRestoring.value,
    );

    const { data: ticketTypesRaw } = useLiveQuery(
        (qb) => {
            const col = powersync.collections.ticket_types.value;
            const pid = powersync.activeProgramIdRef.value.trim();
            if (!col || pid.length === 0) {
                return undefined;
            }
            return qb.from({ tt: col }).where(({ tt }) => eq(tt.program_id, pid));
        },
        [powersync.collections.ticket_types, powersync.activeProgramIdRef],
    );

    const ticketTypes = computed(() => {
        const language = String(locale.value);
        return liveQueryRows<TicketTypeOutput>(ticketTypesRaw.value)
            .map((type) => ({
                id: String(type.id),
                title: String(type.title ?? '—'),
                price: formatTicketTypePrice(type, language, t),
            }))
            .sort((a, b) => a.title.localeCompare(b.title, language));
    });

    const ticketTypeOptions = computed(() =>
        ticketTypes.value.map(({ id, title, price }) => ({ value: id, label: `${title} · ${price}` })),
    );

    const ticketTypeTitlesById = computed((): Record<string, string> =>
        Object.fromEntries(ticketTypes.value.map(({ id, title }) => [id, title])),
    );

    const ticketLines = computed((): BookingTicketLine[] => {
        const people = manifestEntry.value?.people ?? [];
        const titles = ticketTypeTitlesById.value;
        const names = distinctNames(
            tickets.value.map((ticket) => ({
                key: ticket.id,
                orderKey: ticket.id,
                name: bookingTicketDisplayName(ticket),
            })),
        );
        return tickets.value.map((ticket) => {
            const { id: key } = ticket;
            const person = people.find(({ ticketId }) => ticketId === key);
            return {
                ticket,
                name: person?.name ?? names.get(key) ?? '—',
                typeTitle: titles[ticket.ticket_type_id ?? ''] ?? '',
                mark: person == null ? null : manifestPersonMark(person),
            };
        });
    });

    let isRefused = false;

    const save = handleSubmit(async (values: BookingEditFormValues) => {
        if (saveLockReason.value !== '') {
            return;
        }

        // Answers that staff did not touch are not sent: they may have been missing from the start.
        const changedAnswers = hasChangedAnswers.value;
        const { customFieldMap } = answerValidation.value;
        if (changedAnswers && customFieldMap === null) {
            showsAnswerErrors.value = true;
            isRefused = true;
            return;
        }

        if (moveExceedsCapacity.value) {
            $q.notify({ type: 'negative', message: t('programsControl.capacityFull') });
            return;
        }

        const isRebooking = isCancelled.value;

        await runWithNotify(
            async () => {
                const movesToOtherTrip = tripChanged.value;
                const restoreCancelled = isCancelled.value && movesToOtherTrip;

                await updateBooking(bookingId.value, {
                    tripId: values.tripId,
                    contactName: values.contact_name,
                    contactEmail: values.contact_email,
                    contactPhone: values.contact_phone,
                    ...(restoreCancelled ? { deletedAt: null } : {}),
                });

                if (movesToOtherTrip) {
                    await clearSeatReleases(tickets.value.filter(isSeatReleased).map((ticket) => ticket.id));
                }

                if (changedAnswers && customFieldMap !== null) {
                    for (const ticket of tickets.value) {
                        await updateBookingTicket(String(ticket.id), {
                            customFieldMap,
                        });
                    }
                }
            },
            {
                successMessage: isRebooking
                    ? t('programsControlAdmin.bookingRebooked')
                    : t('programsControlAdmin.bookingSaved'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }, () => {
        isRefused = true;
    });

    async function onSaveSubmit(event?: Event): Promise<void> {
        isRefused = false;
        await save(event);
        // Only now: the fields are disabled while the booking is saved, and could not take the focus.
        if (isRefused) {
            onInvalid();
        }
    }

    async function onConfirmBooking(): Promise<void> {
        if (!canConfirmBooking.value) {
            $q.notify({ type: 'negative', message: t('programsControl.capacityFull') });
            return;
        }

        isConfirming.value = true;
        try {
            await runWithNotify(() => confirmBooking(bookingId.value), {
                successMessage: t('programsControlAdmin.bookingConfirmed'),
                errorGeneric: t('programsControl.errorGeneric'),
            });
        } finally {
            isConfirming.value = false;
        }
    }

    /** The booking as it is saved: the form may hold changes, such as another trip. */
    function bookingScope(): BookingScope {
        const trip = tripRows.value.find(
            (row) => String(row.id) === String(currentBooking.value?.trip_id ?? ''),
        );
        return {
            name: contactNameSaved.value,
            ticketCount: tickets.value.length,
            departure: trip == null ? '—' : formatTripSelectLabel(trip),
        };
    }

    function confirmRestoreBooking(): void {
        confirm({
            title: t('programsControlAdmin.restoreBookingConfirmTitle'),
            message: [
                bookingLabel(bookingScope()),
                t(
                    String(currentBooking.value?.contact_email ?? '').trim() === ''
                        ? 'programsControl.noEmailToGuest'
                        : 'programsControlAdmin.restoreBookingEmail',
                ),
            ],
            okLabel: t('programsControlAdmin.restoreBooking'),
            cancelLabel: t('programsControl.keepCancelled'),
            isDestructive: false,
            onOk: async () => {
                isRestoring.value = true;
                try {
                    await runWithNotify(
                        async () => {
                            await updateBooking(bookingId.value, { deletedAt: null });
                        },
                        {
                            successMessage: t('programsControlAdmin.bookingRestored'),
                            errorGeneric: t('programsControl.errorGeneric'),
                        },
                    );
                } finally {
                    isRestoring.value = false;
                }
            },
        });
    }

    function confirmCancelBooking(): void {
        openCancelBookingDialog({
            ...bookingScope(),
            onOk: async () => {
                isCancelling.value = true;
                try {
                    await runWithNotify(
                        async () => {
                            await cancelBooking(bookingId.value);
                        },
                        {
                            successMessage: t('programsControl.bookingCancelled'),
                            errorGeneric: t('programsControl.errorGeneric'),
                        },
                    );
                } finally {
                    isCancelling.value = false;
                }
            },
        });
    }

    function confirmDeleteBooking(): void {
        confirm({
            title: t('programsControlAdmin.deleteBookingTitle'),
            message: [
                t('programsControlAdmin.deleteBookingMessage', {
                    name: contactNameSaved.value,
                }),
                t('programsControl.noEmailToGuest'),
            ],
            okLabel: t('common.delete'),
            cancelLabel: t('common.keep'),
            isDestructive: true,
            onOk: async () => {
                isDeleting.value = true;
                try {
                    await deleteBooking(bookingId.value);
                    isDeleted.value = true;
                    $q.notify({ type: 'positive', message: t('programsControlAdmin.bookingDeleted') });
                    onDeleted();
                } catch (error) {
                    notifyError(error, t('programsControl.errorGeneric'));
                } finally {
                    isDeleting.value = false;
                }
            },
        });
    }

    /** The server refuses a new ticket without every answer. */
    function hasAnswersForTicket(): boolean {
        if (answerValidation.value.customFieldMap !== null) {
            return true;
        }
        showsAnswerErrors.value = true;
        $q.notify({ type: 'negative', message: t('programsControlAdmin.answersRequiredForTicket') });
        return false;
    }

    function openAddTicket(): void {
        if (!hasAnswersForTicket()) {
            onInvalid();
            return;
        }
        editedTicketId.value = null;
        ticketInitialValues.value = {
            ticketTypeId: '',
            name: String(currentBooking.value?.contact_name ?? ''),
            email: String(currentBooking.value?.contact_email ?? ''),
            country: DEFAULT_COUNTRY_CODE,
        };
        ticketDialogOpen.value = true;
    }

    function openEditTicket(ticket: BookingTicketOutput): void {
        editedTicketId.value = ticket.id;
        ticketInitialValues.value = {
            ticketTypeId: String(ticket.ticket_type_id ?? ''),
            name: String(ticket.name ?? ''),
            email: String(ticket.email ?? ''),
            country: String(ticket.country ?? DEFAULT_COUNTRY_CODE),
        };
        ticketDialogOpen.value = true;
    }

    async function onSubmitTicket(values: BookingTicketRowValues): Promise<void> {
        const ticketId = editedTicketId.value;
        const { customFieldMap } = answerValidation.value;
        const lockReason = ticketId === null || areTicketsReadOnly.value ? ticketsLockReason.value : '';
        if (lockReason !== '') {
            $q.notify({ type: 'negative', message: lockReason });
            return;
        }
        if (ticketId === null && !hasAnswersForTicket()) {
            return;
        }

        isSavingTicket.value = true;
        await runWithNotify(
            async () => {
                if (ticketId !== null) {
                    await updateBookingTicket(ticketId, values);
                } else {
                    await insertBookingTicket(bookingId.value, {
                        ticketTypeId: values.ticketTypeId,
                        name: values.name,
                        email: values.email,
                        country: values.country,
                        customFieldMap: customFieldMap ?? {},
                    });
                }
                ticketDialogOpen.value = false;
            },
            {
                successMessage:
                    ticketId === null
                        ? t('programsControlAdmin.ticketAdded')
                        : t('programsControlAdmin.ticketSaved'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
        isSavingTicket.value = false;
    }

    function confirmDeleteTicket({ ticket, name }: BookingTicketLine): void {
        const remaining = tickets.value.length - 1;
        const onOk = (): Promise<void> =>
            removeBookingTicket(String(ticket.id), bookingId.value, remaining + 1);

        if (remaining === 0) {
            openCancelBookingDialog({ ...bookingScope(), onOk });
            return;
        }

        confirm({
            title: t('programsControlAdmin.removeTicketTitle'),
            message: [
                t(
                    'programsControlAdmin.removeTicketMessage',
                    { name, count: remaining },
                    remaining,
                ),
                t('programsControl.noEmailToGuest'),
            ],
            okLabel: t('programsControlAdmin.removeTicket'),
            cancelLabel: t('programsControlAdmin.keepTicket'),
            isDestructive: true,
            onOk,
        });
    }

    return {
        t,
        currentBooking,
        showNotFound,
        status,
        contactNameSaved,
        departureLabel,
        tripCard,
        checkIn,
        isCancelled,
        isCancelledByTrip,
        canRestoreBooking,
        restoreBlockedReason,
        isRestoring,
        confirmRestoreBooking,
        isConfirming,
        onConfirmBooking,
        tripId,
        tripIdProps,
        tripOptions,
        tripLockReason,
        moveExceedsCapacity,
        contactName,
        contactNameProps,
        contactEmail,
        contactEmailProps,
        contactPhone,
        contactPhoneProps,
        bookingQuestions,
        customAnswers,
        customAnswerErrors,
        hasUnsavedChanges,
        isSubmitting,
        isDeleting,
        isCancelling,
        saveLockReason,
        canCancelBooking,
        canDeleteBooking,
        onSaveSubmit,
        confirmCancelBooking,
        confirmDeleteBooking,
        ticketLines,
        ticketConstraints,
        ticketQuantities,
        ticketQuantitiesWith,
        ticketsLockReason,
        areTicketsReadOnly,
        openAddTicket,
        openEditTicket,
        confirmDeleteTicket,
        ticketTypeOptions,
        ticketTypeTitlesById,
        ticketDialogOpen,
        editedTicketId,
        ticketInitialValues,
        isSavingTicket,
        onSubmitTicket,
    };
}
