import { useForm } from 'vee-validate';
import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQuasar } from 'quasar';
import { useLiveQuery } from './useLiveQuery';
import { eq } from '@tanstack/db';
import {
    createBookingEditFormSchema,
    type BookingEditFormValues,
    type BookingTicketRowValues,
} from '../models/bookings/bookings.validation';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
import { DEFAULT_COUNTRY_CODE } from './useCountryOptions';
import { useTripSeats } from './useTripSeats';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import {
    bookingTicketDisplayName,
    mapControlPanelTripCardRow,
} from '../powersync/control-panel-queries';
import { liveQueryRows, rowsSoFar } from '../powersync/live-query-casts';
import { LocalDataNotReadyError, writeTogether, type WriteRow } from '../powersync/local-writes';
import type { BookingOutput } from '../powersync/bookings.collection';
import type { BookingTicketOutput } from '../powersync/booking-tickets.collection';
import type { PassengerOutput } from '../powersync/passengers.collection';
import type { TicketTypeOutput } from '../powersync/ticket-types.collection';
import { useBookingAdminCrud } from './useBookingAdminCrud';
import { useBookingCustomAnswers } from './useBookingCustomAnswers';
import { useProgram } from './useProgram';
import { useProgramTicketTypes } from './useProgramTicketTypes';
import { useProgramTripSelectOptions } from './useProgramTripSelectOptions';
import { useCancellationDialogs, type BookingScope } from './useCancellationDialogs';
import { useConfirmDialog } from './useConfirmDialog';
import { useControlBookingCheckIn } from './useControlBookingCheckIn';
import { useChangeAnnouncement } from './useChangeAnnouncement';
import { useNotifyErrorFromCatch } from './useNotifyErrorFromCatch';
import { useEditedRow } from './useEditedRow';
import { useFollowedRow, useSavedValues, useSettledRow } from './useSavedValues';
import {
    bookingActionBlock,
    bookingActionReasons,
    isBookingCancelled,
    isCancelledWithTrip,
    type BookingSituation,
} from '../utilities/booking-actions';
import { boardedPeople } from '../utilities/boarded-people';
import { isSeatReleased } from '../utilities/booking-attendance';
import { bookingConfirmationState } from '../utilities/booking-confirmation';
import type { BookingDisplayStatus } from '../utilities/booking-display-status';
import { cleanPhone } from '../utilities/clean-text';
import { controlPanelProductTitle } from '../utilities/control-panel-day-board';
import { distinctNames, manifestPersonMark, type ManifestMark } from '../utilities/control-panel-manifest';
import {
    customAnswersFromFieldMap,
    parseBookingTicketCustomFields,
    parseProgramBookingQuestions,
} from '../utilities/program-booking-questions';
import type { FormChanges } from '../utilities/form-changes';
import { formatDepartureParts, formatSpokenTime } from '../utilities/program-timezone-datetime';
import { formatTicketTypePrice } from '../utilities/ticket-type-display';
import { formatTripSelectLabel } from '../utilities/trip-select-label';
import { parseTripTicketConstraints } from '../utilities/trip-ticket-constraints';
import { UserFacingError } from '../utilities/user-facing-error';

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
    { onAnswersMissing, onDeleted }: {
        /** A ticket cannot be added: a field of the form shows why. */
        onAnswersMissing: () => void;
        onDeleted: () => void;
    },
) {
    const powersync = getAppPowerSyncContext();
    const { t, locale } = useI18n();
    const $q = useQuasar();
    const { confirm } = useConfirmDialog();
    const { bookingLabel, confirmCancelBooking: openCancelBookingDialog } = useCancellationDialogs();
    const { notifyError } = useNotifyErrorFromCatch();
    const { saveAndAnnounce } = useChangeAnnouncement();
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
    const newTicketValues = ref<BookingTicketRowValues>({
        ticketTypeId: '',
        name: '',
        email: '',
        country: DEFAULT_COUNTRY_CODE,
    });

    const bookingId = computed(() => String(toValue(bookingIdSource) ?? '').trim());

    const schema = computed(() => createBookingEditFormSchema(t, () => String(currentBooking.value?.contact_phone ?? '')));
    const form = useForm<BookingEditFormValues>({
        validationSchema: schema,
        initialValues: {
            tripId: '',
            contact_name: '',
            contact_email: '',
            contact_phone: '',
        },
    });
    const { handleSubmit, defineField, isSubmitting } = form;

    const quasarField = createQuasarFieldBinder(defineField);
    const [tripId, tripIdProps] = quasarField('tripId');
    const [contactName, contactNameProps] = quasarField('contact_name');
    const [contactEmail, contactEmailProps] = quasarField('contact_email');
    const [contactPhone, contactPhoneProps] = quasarField('contact_phone');

    const program = useProgram(powersync.activeProgramIdRef);
    const bookingQuestions = computed(() => parseProgramBookingQuestions(program.value?.booking_questions));

    const { data: bookingRaw, isReady: isBookingReady } = useLiveQuery(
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
        return rows?.[0] ?? null;
    });

    const { tripRows, programTimezone } = useProgramTripSelectOptions({
        onlyScheduledOrBoardingTrips: true,
        alwaysIncludeTripIds: computed(() => {
            const id = String(currentBooking.value?.trip_id ?? '').trim();
            return id.length > 0 ? [id] : [];
        }),
    });

    const isCancelled = computed(() => isBookingCancelled(currentBooking.value?.deleted_at));

    const showNotFound = computed(() => isBookingReady.value && currentBooking.value == null);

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

    /** In the order in which they were created, like on the trip card. The sheet waits for `isSituationLoaded`. */
    const tickets = computed(() =>
        [...rowsSoFar(liveQueryRows<BookingTicketOutput>(ticketsRaw.value))].sort((a, b) =>
            a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
        ),
    );

    const { openedRow: openedTicket, editedRow: editedTicket } = useEditedRow(() => tickets.value);
    /** Null while the dialog adds a ticket. */
    const editedTicketId = computed(() => editedTicket.value?.id ?? null);
    const ticketInitialValues = computed(
        (): BookingTicketRowValues =>
            editedTicket.value === null
                ? newTicketValues.value
                : {
                      ticketTypeId: String(editedTicket.value.ticket_type_id ?? ''),
                      name: String(editedTicket.value.name ?? ''),
                      email: String(editedTicket.value.email ?? ''),
                      country: String(editedTicket.value.country ?? DEFAULT_COUNTRY_CODE),
                  },
    );

    const { answersByQuestion, customAnswers, answerValidation } = useBookingCustomAnswers(bookingQuestions);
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

    const peopleOnBoard = computed(() => boardedPeople(rowsSoFar(liveQueryRows<PassengerOutput>(passengersRaw.value))));

    const {
        nowMs,
        tripCardRows,
        loadCard,
        hasSeats,
        tripBlock,
        takeSeats,
        tripSelectLabel,
    } = useTripSeats(powersync.activeProgramIdRef, tripRows);

    /** Card of the trip where the booking is saved: the form may hold another one. */
    const tripCard = computed(() => {
        const row = tripCardRows.value?.find(({ id }) => String(id) === currentBooking.value?.trip_id);
        return row == null ? null : mapControlPanelTripCardRow(row, nowMs.value);
    });

    const contactNameSaved = computed(() => String(currentBooking.value?.contact_name ?? '').trim() || '—');

    const checkIn = useControlBookingCheckIn({
        id: bookingId,
        contactName: contactNameSaved,
        card: tripCard,
        loadCard,
        tickets,
        peopleOnBoard,
        programTimezone,
        nowMs,
    });
    const { manifestEntry } = checkIn;

    /** As it is saved, whatever the form holds. */
    const situation = computed((): BookingSituation => ({
        booking: currentBooking.value ?? { deleted_at: null },
        voyage: tripCard.value?.voyage ?? null,
        ticketCount: tickets.value.length,
        passengerCount: peopleOnBoard.value.length,
    }));

    /** The same without what the device has not saved yet: the form locks and unlocks its fields from it. */
    const settled = useSettledRow(() => ({ id: bookingId.value, situation: situation.value }));
    const settledSituation = computed(() => settled.value.situation);

    /** Until then, a booking may look like it has no ticket, nobody on board or a trip still to leave. */
    const isSituationLoaded = computed(
        () =>
            ticketsRaw.value !== null &&
            passengersRaw.value !== null &&
            tripCardRows.value !== null &&
            tripRows.value !== null,
    );

    function sentences(keys: string[]): string {
        return keys.map((key) => t(key)).join(' ');
    }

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

    const savedTripId = (): string => String(currentBooking.value?.trip_id ?? '').trim();

    /** Whether staff chose another trip, not whether another device moved the booking. */
    const tripChanged = computed(() => {
        const { tripId: chosenTripId } = changesOf({ tripId: String(tripId.value ?? '').trim() });
        return chosenTripId !== undefined && chosenTripId !== savedTripId();
    });

    const selectedTrip = computed(
        () =>
            tripRows.value?.find(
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

    /** Back on its own trip, the booking does not take the seats that were given away. */
    const ownSeatCount = computed(() => tickets.value.filter((ticket) => !isSeatReleased(ticket)).length);

    const selectedTripBlock = computed(() =>
        tripBlock(
            tripRows.value,
            String(tripId.value ?? '').trim(),
            tripChanged.value ? tickets.value.length : ownSeatCount.value,
        ),
    );

    /** Why the booking cannot move to the trip in the form. On an unchanged trip it already holds its seats, so saving takes none. */
    const tripBlockedReason = computed((): string =>
        tripChanged.value && selectedTripBlock.value !== null ? t(selectedTripBlock.value) : '',
    );

    const restoreBlock = computed(() =>
        bookingActionBlock(situation.value, 'restore', { tripBlock: selectedTripBlock.value }),
    );

    const canRestoreBooking = computed(
        () => restoreBlock.value === null && !tripChanged.value && !isSubmitting.value && !isDeleting.value,
    );

    /** The status of the booking says the rest. */
    const restoreBlockedReason = computed((): string =>
        restoreBlock.value !== null && isCancelled.value && !currentLocks.value.isCancelledByTrip && !tripChanged.value
            ? t(restoreBlock.value)
            : '',
    );

    const confirmationState = computed(() =>
        bookingConfirmationState(currentBooking.value?.confirmation_expires_at, nowMs.value),
    );

    const status = computed((): BookingDisplayStatus =>
        isCancelled.value ? 'cancelled' : confirmationState.value,
    );

    const confirmBlock = (tripBlock: string | null): string | null =>
        bookingActionBlock(situation.value, 'confirm', { tripBlock, nowMs: Date.now() });

    /** What the situation of the booking locks, and why: empty when it does not. */
    const locksOf = (of: BookingSituation) => ({
        isCancelledByTrip: isCancelledWithTrip(of.booking),
        areTicketsReadOnly: bookingActionBlock(of, 'editTicket') !== null,
        tripReason: sentences(bookingActionReasons(of, 'changeTrip')),
        saveReason: sentences(bookingActionReasons(of, 'save', { changesTrip: tripChanged.value })),
    });
    /** As the rows show, even before the device has saved them: for what the page says, and to check before a write. */
    const currentLocks = computed(() => locksOf(situation.value));
    /** Once the device has saved them: for the fields and the buttons of the form. */
    const settledLocks = computed(() => locksOf(settledSituation.value));

    function addTicketReasons(isFull: boolean): string {
        return sentences(
            bookingActionReasons(situation.value, 'addTicket', { isTripFull: isFull, nowMs: nowMs.value }),
        );
    }

    /** What blocks every ticket, whatever the seats left. */
    const ticketsLockReason = computed(() => addTicketReasons(false));

    /** A new ticket takes a seat, except on a booking that was not confirmed in time. */
    const takesSeatForTicket = (): boolean =>
        bookingActionBlock(situation.value, 'addTicket', { isTripFull: true, nowMs: Date.now() }) !== null;

    const addTicketBlockedReason = computed((): string =>
        ticketsLockReason.value === '' ? addTicketReasons(!hasSeats(String(currentBooking.value?.trip_id ?? ''), 1)) : '',
    );

    const removeTicketBlockedReason = computed(() => sentences(bookingActionReasons(situation.value, 'removeTicket')));

    const canRemoveTicket = computed(() => isSituationLoaded.value && removeTicketBlockedReason.value === '');

    const tripOptions = computed(() => {
        const currentTripId = String(currentBooking.value?.trip_id ?? '').trim();
        const ticketCount = tickets.value.length;

        return rowsSoFar(tripRows.value).map((trip) => {
            const tripIdValue = String(trip.id);

            return {
                value: tripIdValue,
                label: tripSelectLabel(trip, programTimezone.value),
                disable: tripIdValue !== currentTripId && !hasSeats(tripIdValue, ticketCount),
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

    const { hasChanges: hasChangedFields, changesOf } = useSavedValues(
        form,
        () => savedValues.value && { id: bookingId.value, values: savedValues.value },
        {
            asSaved: { contact_phone: (phone) => cleanPhone(String(phone ?? '')) },
            // Someone boarded meanwhile: saving another trip would take them away from their booking.
            isLocked: (field) => field === 'tripId' && bookingActionBlock(settledSituation.value, 'changeTrip') !== null,
        },
    );

    /**
     * Every ticket holds the answers of the booking. Null until they are loaded, with the questions: nothing is then
     * followed or saved, as a missing program looks like one without questions, and would erase the answers.
     */
    const savedAnswers = computed((): Record<string, string> | null => {
        if (savedValues.value === null || ticketsRaw.value === null || program.value === null) {
            return null;
        }
        const answers = customAnswersFromFieldMap(
            bookingQuestions.value,
            parseBookingTicketCustomFields(tickets.value[0]?.custom_fields),
        );
        return Object.fromEntries(bookingQuestions.value.map((question, index) => [question, answers[index]]));
    });

    /** Says so when they are not. */
    function areAnswersLoaded(): boolean {
        if (savedAnswers.value === null) {
            notifyError(new LocalDataNotReadyError(), t('programsControl.errorGeneric'));
        }
        return savedAnswers.value !== null;
    }

    const { hasChanges: hasChangedAnswers, changesOf: changedAnswersOf } = useFollowedRow(
        () => savedAnswers.value && { id: bookingId.value, values: savedAnswers.value },
        {
            read: (question) => customAnswersFromFieldMap([question], answersByQuestion.value)[0],
            write: (answers, kept) => {
                answersByQuestion.value = { ...answers, ...(kept as Record<string, string>) };
            },
            isSaving: isSubmitting,
        },
        {
            onReset: () => {
                showsAnswerErrors.value = false;
            },
        },
    );

    const hasUnsavedChanges = computed(
        () => savedValues.value !== null && !isDeleted.value && (hasChangedFields.value || hasChangedAnswers.value),
    );

    const removal = computed(() => (tickets.value.length === 0 ? 'delete' : 'cancel'));

    const isRemovable = computed(
        () => isSituationLoaded.value && bookingActionBlock(situation.value, removal.value) === null,
    );

    const canDeleteBooking = computed(() => isRemovable.value && removal.value === 'delete');

    const canCancelBooking = computed(
        () =>
            isRemovable.value &&
            removal.value === 'cancel' &&
            !isSubmitting.value &&
            !isDeleting.value &&
            !isRestoring.value,
    );

    /** Nothing for a cancelled booking: its status says it. */
    const cancelBlockedReason = computed((): string =>
        isSituationLoaded.value && !isCancelled.value
            ? sentences(bookingActionReasons(situation.value, removal.value))
            : '',
    );

    const { data: ticketTypesRaw } = useProgramTicketTypes(powersync.activeProgramIdRef);

    /** Null until they are loaded: the sheet does not wait for them, so that a boarding never does. */
    const ticketTypes = computed(() => {
        const language = String(locale.value);
        const rows = liveQueryRows<TicketTypeOutput>(ticketTypesRaw.value);
        return rows && rows
            .map((type) => ({
                id: String(type.id),
                title: String(type.title ?? '—'),
                price: formatTicketTypePrice(type, language, t),
            }))
            .sort((a, b) => a.title.localeCompare(b.title, language));
    });

    const ticketTypeOptions = computed(() =>
        ticketTypes.value && ticketTypes.value.map(({ id, title, price }) => ({ value: id, label: `${title} · ${price}` })),
    );

    const ticketTypeTitlesById = computed((): Record<string, string> =>
        Object.fromEntries(rowsSoFar(ticketTypes.value).map(({ id, title }) => [id, title])),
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

    /** Someone may have boarded with this booking, or the chosen trip been cancelled, while a write waited for its turn. */
    function assertUnlocked(lockReason: string): void {
        if (lockReason !== '') {
            throw new UserFacingError(lockReason);
        }
    }

    const onSaveSubmit = handleSubmit(async (values: BookingEditFormValues) => {
        // The button is only grey once the device has saved what locks the booking.
        const lockReason = currentLocks.value.saveReason;
        if (lockReason !== '') {
            $q.notify({ type: 'negative', message: lockReason });
            return;
        }

        // Answers that staff did not touch are not sent: they may have been missing from the start.
        const changedAnswers = hasChangedAnswers.value;
        if (changedAnswers && !areAnswersLoaded()) {
            return;
        }
        const { customFieldMap } = answerValidation.value;
        showsAnswerErrors.value = changedAnswers && customFieldMap === null;
        if (showsAnswerErrors.value) {
            return;
        }

        if (tripBlockedReason.value !== '') {
            $q.notify({ type: 'negative', message: tripBlockedReason.value });
            return;
        }

        const isRebooking = isCancelled.value;
        const saveAnswers = (write: WriteRow): void => {
            if (changedAnswers && customFieldMap !== null) {
                // The tickets may be gone since the click, for the time of a reload.
                if (savedAnswers.value === null) {
                    throw new LocalDataNotReadyError();
                }
                const answers = { ...savedAnswers.value, ...(changedAnswersOf(customFieldMap) as Record<string, string>) };
                tickets.value.forEach((ticket) => updateBookingTicket(write, ticket.id, { customFieldMap: answers }));
            }
        };

        await saveAndAnnounce(
            async () => {
                const { tripId, ...contact } = changesOf(values);
                const changes = {
                    contactName: contact.contact_name,
                    contactEmail: contact.contact_email,
                    contactPhone: contact.contact_phone,
                };
                if (tripId !== undefined && tripId !== savedTripId()) {
                    return takeSeats(
                        () => {
                            assertUnlocked(currentLocks.value.tripReason);
                            assertUnlocked(tripBlockedReason.value);
                            return { tripId, count: tickets.value.length };
                        },
                        () =>
                            writeTogether((write) => {
                                updateBooking(write, bookingId.value, {
                                    ...changes,
                                    tripId,
                                    ...(isCancelled.value ? { deletedAt: null } : {}),
                                });
                                clearSeatReleases(write, tickets.value.filter(isSeatReleased).map((ticket) => ticket.id));
                                saveAnswers(write);
                            }),
                    );
                }

                return writeTogether((write) => {
                    updateBooking(write, bookingId.value, changes);
                    saveAnswers(write);
                });
            },
            {
                kind: 'saved',
                done: isRebooking
                    ? t('programsControlAdmin.bookingRebooked')
                    : t('programsControlAdmin.bookingSaved'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    });

    async function onConfirmBooking(): Promise<void> {
        isConfirming.value = true;
        try {
            await saveAndAnnounce(
                () =>
                    takeSeats(
                        () => {
                            const tripId = savedTripId();
                            const block = confirmBlock(tripBlock(tripRows.value, tripId, 0));
                            if (block !== null) {
                                throw new UserFacingError(t(block));
                            }
                            // It lost its seats if it was not confirmed in time.
                            return { tripId, count: confirmBlock('programsControl.capacityFull') === null ? 0 : ownSeatCount.value };
                        },
                        () => writeTogether((write) => confirmBooking(write, bookingId.value)),
                    ),
                {
                    kind: 'saved',
                    done: t('programsControlAdmin.bookingConfirmed'),
                    errorGeneric: t('programsControl.errorGeneric'),
                },
            );
        } finally {
            isConfirming.value = false;
        }
    }

    /** The booking as it is saved: the form may hold changes, such as another trip. */
    function bookingScope(): BookingScope {
        const trip = tripRows.value?.find(
            (row) => String(row.id) === String(currentBooking.value?.trip_id ?? ''),
        );
        return {
            bookingId: bookingId.value,
            name: contactNameSaved.value,
            ticketCount: tickets.value.length,
            departure: trip == null ? '—' : formatTripSelectLabel(trip, programTimezone.value, String(locale.value)),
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
                    await saveAndAnnounce(
                        () =>
                            // Another device may have sold the seats while the question was open.
                            takeSeats(
                                () => ({ tripId: savedTripId(), count: ownSeatCount.value }),
                                () => writeTogether((write) => updateBooking(write, bookingId.value, { deletedAt: null })),
                            ),
                        {
                            kind: 'saved',
                            done: t('programsControlAdmin.bookingRestored'),
                            errorGeneric: t('programsControl.errorGeneric'),
                        },
                    );
                } finally {
                    isRestoring.value = false;
                }
            },
        });
    }

    async function cancelWholeBooking(announced: { isEmailAnnounced: boolean }): Promise<void> {
        isCancelling.value = true;
        try {
            await saveAndAnnounce(() => cancelBooking(bookingId.value, announced), {
                kind: 'cancelled',
                done: t('programsControl.bookingCancelled'),
                errorGeneric: t('programsControl.errorGeneric'),
            });
        } finally {
            isCancelling.value = false;
        }
    }

    function confirmCancelBooking(): void {
        void openCancelBookingDialog({ ...bookingScope(), onOk: cancelWholeBooking });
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
                await saveAndAnnounce(
                    async () => {
                        const saved = await deleteBooking(bookingId.value);
                        isDeleted.value = true;
                        onDeleted();
                        return saved;
                    },
                    {
                        kind: 'deleted',
                        done: t('programsControlAdmin.bookingDeleted'),
                        errorGeneric: t('programsControl.errorGeneric'),
                    },
                );
                isDeleting.value = false;
            },
        });
    }

    /** The server refuses a new ticket without every answer. */
    function hasAnswersForTicket(): boolean {
        if (!areAnswersLoaded()) {
            return false;
        }
        if (answerValidation.value.customFieldMap !== null) {
            return true;
        }
        showsAnswerErrors.value = true;
        $q.notify({ type: 'negative', message: t('programsControlAdmin.answersRequiredForTicket') });
        return false;
    }

    function openAddTicket(): void {
        if (!hasAnswersForTicket()) {
            onAnswersMissing();
            return;
        }
        openedTicket.value = null;
        newTicketValues.value = {
            ticketTypeId: '',
            name: String(currentBooking.value?.contact_name ?? ''),
            email: String(currentBooking.value?.contact_email ?? ''),
            country: DEFAULT_COUNTRY_CODE,
        };
        ticketDialogOpen.value = true;
    }

    function openEditTicket(ticket: BookingTicketOutput): void {
        openedTicket.value = ticket;
        ticketDialogOpen.value = true;
    }

    async function onSubmitTicket(
        values: BookingTicketRowValues,
        changes: FormChanges<BookingTicketRowValues>,
    ): Promise<void> {
        if (isSavingTicket.value) {
            return;
        }
        const ticketId = editedTicketId.value;
        const { customFieldMap } = answerValidation.value;
        const lockReason = ticketId === null || currentLocks.value.areTicketsReadOnly ? ticketsLockReason.value : '';
        if (lockReason !== '') {
            $q.notify({ type: 'negative', message: lockReason });
            return;
        }
        if (ticketId === null && !hasAnswersForTicket()) {
            return;
        }

        isSavingTicket.value = true;
        await saveAndAnnounce(
            async () => {
                let saved;
                if (ticketId !== null) {
                    saved = await writeTogether((write) => updateBookingTicket(write, ticketId, changes));
                } else {
                    saved = await takeSeats(
                        () => {
                            assertUnlocked(ticketsLockReason.value);
                            return { tripId: savedTripId(), count: takesSeatForTicket() ? 1 : 0 };
                        },
                        () =>
                            insertBookingTicket(bookingId.value, {
                                ticketTypeId: values.ticketTypeId,
                                name: values.name,
                                email: values.email,
                                country: values.country,
                                customFieldMap: customFieldMap ?? {},
                            }),
                    );
                }
                ticketDialogOpen.value = false;
                return saved;
            },
            {
                kind: 'saved',
                done:
                    ticketId === null
                        ? t('programsControlAdmin.ticketAdded')
                        : t('programsControlAdmin.ticketSaved'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
        isSavingTicket.value = false;
    }

    /** Does what the question said, unless the ticket can no longer go, or became the last one or stopped being it. */
    async function answerDeleteTicket(
        line: BookingTicketLine,
        { isLast, act }: { isLast: boolean; act: () => Promise<void> },
    ): Promise<void> {
        const isStillThere = tickets.value.some(({ id }) => id === line.ticket.id);
        if (!isStillThere || removeTicketBlockedReason.value !== '') {
            notifyError(null, isStillThere ? removeTicketBlockedReason.value : t('programsControlAdmin.ticketAlreadyRemoved'));
            return;
        }
        if ((tickets.value.length === 1) !== isLast) {
            // Another device added or removed tickets meanwhile: the answer was for something else.
            confirmDeleteTicket(line);
            return;
        }

        await act();
    }

    async function deleteTicket(ticketId: string): Promise<void> {
        await saveAndAnnounce(() => removeBookingTicket(ticketId), {
            kind: 'deleted',
            done: t('programsControlAdmin.ticketRemoved'),
            errorGeneric: t('programsControl.errorGeneric'),
        });
    }

    /** The last ticket stays, on a booking that is cancelled. */
    function confirmDeleteTicket(line: BookingTicketLine): void {
        const { name } = line;
        const remaining = tickets.value.length - 1;

        if (remaining === 0) {
            void openCancelBookingDialog({
                ...bookingScope(),
                onOk: (announced) =>
                    answerDeleteTicket(line, { isLast: true, act: () => cancelWholeBooking(announced) }),
            });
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
            onOk: () => answerDeleteTicket(line, { isLast: false, act: () => deleteTicket(line.ticket.id) }),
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
        currentLocks,
        settledLocks,
        canRestoreBooking,
        restoreBlockedReason,
        isRestoring,
        confirmRestoreBooking,
        isConfirming,
        onConfirmBooking,
        tripId,
        tripIdProps,
        tripOptions,
        tripBlockedReason,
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
        cancelBlockedReason,
        canCancelBooking,
        canDeleteBooking,
        onSaveSubmit,
        confirmCancelBooking,
        confirmDeleteBooking,
        ticketLines,
        isSituationLoaded,
        ticketConstraints,
        ticketQuantities,
        ticketQuantitiesWith,
        ticketsLockReason,
        addTicketBlockedReason,
        canRemoveTicket,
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
