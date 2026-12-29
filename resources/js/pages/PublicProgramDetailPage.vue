<template>
    <q-page class="max-w-[600px] mx-auto">
        <div v-if="isLoading && !isLoadFailed" class="row justify-center p-4">
            <q-spinner color="primary" size="48px" />
        </div>

        <template v-else-if="program">
            <PublicProgramBanner v-model:is-description-open="isDescriptionOpen" :name="program.name"
                :description="program.description" :image-url="programBannerSrc" />

            <AppAlertBanner v-if="noticeKey && createdBooking === null" role="alert" class="mx-4 mt-4">
                {{ t(noticeKey) }}
            </AppAlertBanner>

            <section v-if="createdBooking" class="row justify-center py-3 sm:py-12">
                <PublicBookingResult :key="createdBooking.id" :booking="createdBooking"
                    :program-timezone="programTimezone" @change="updateBooking" @book-another="onBookAnother" />
            </section>

            <q-stepper v-else-if="hasBookingFlow" :model-value="step" animated flat bordered header-nav
                class="public-booking-stepper" @update:model-value="goBackToStep(Number($event))">
                <q-step :name="1" :title="t('publicBooking.stepTrip')" :done="step > 1" :header-nav="step > 1"
                    :caption="doneCaption(1)">
                    <h2 id="booking-step-1-title" tabindex="-1" class="sr-only">
                        {{ stepProgress(1) }} {{ t('publicBooking.stepTrip') }}
                    </h2>
                    <PublicProgramBookingTripStep :key="tripStepResetKey" :trip-options="tripOptions"
                        :program-timezone="programTimezone" :selected-trip-id="selectedTripId"
                        v-model:selected-product-id="selectedTripProductId"
                        v-model:selected-date-ymd="selectedTripDateYmd" :program-start-date-ymd="program?.start_date"
                        :program-end-date-ymd="program?.end_date" @continue="goToTicketsStep" />
                </q-step>

                <q-step :name="2" :title="t('publicBooking.stepTickets')" :done="step > 2" :disable="!canAccessStep2"
                    :header-nav="step > 2" :caption="doneCaption(2)">
                    <h2 id="booking-step-2-title" tabindex="-1" class="sr-only">
                        {{ stepProgress(2) }} {{ t('publicBooking.stepTickets') }}
                    </h2>
                    <PublicProgramBookingTicketsStep v-model:ticket-quantities="ticketQuantities"
                        :ticket-errors="step2TicketErrors" :show-errors="showsTicketErrors" :can-continue="canAccessStep3"
                        :ticket-type-options="tripTicketTypeOptions" :format-ticket-type-price="formatTicketTypePrice"
                        :selected-trip="selectedTrip" @back="goBackToStep(1)" @continue="goToContactStep">
                        <template #summary>
                            <PublicBookingSummary v-if="chosenSummary" is-compact announces-total :booking="chosenSummary"
                                :price="chosenPrice" />
                        </template>
                    </PublicProgramBookingTicketsStep>
                </q-step>

                <q-step :name="3" :title="t('publicBooking.stepContact')" :disable="!canAccessStep3"
                    :header-nav="false">
                    <h2 id="booking-step-3-title" tabindex="-1" class="sr-only">
                        {{ stepProgress(3) }} {{ t('publicBooking.stepContact') }}
                    </h2>
                    <AppArrivalNotice v-if="selectedTrip" class="mx-4 mt-4"
                        :departure-at="String(selectedTrip.scheduled_departure_at)" :timezone="programTimezone" />
                    <PublicProgramBookingContactStep v-model:contact-name="contactName"
                        v-model:contact-email="contactEmail" v-model:contact-phone="contactPhone"
                        v-model:country="country" :contact-name-props="contactNameProps"
                        :contact-email-props="contactEmailProps" :contact-phone-props="contactPhoneProps"
                        :country-props="countryProps" :submit-error="submitError" :custom-answers="customAnswers"
                        :custom-questions="customQuestions" :custom-answer-errors="customAnswerErrors"
                        :is-submitting="isSubmitting" @update:contact-phone="markChanged('contact_phone')"
                        @update:country="markChanged('country')" @update:custom-answers="changeAnswers"
                        @back="goBackToStep(2)"
                        @submit="onContactSubmit">
                        <template #summary>
                            <PublicBookingSummary v-if="chosenSummary" is-compact :booking="chosenSummary"
                                :price="chosenPrice" />
                        </template>
                    </PublicProgramBookingContactStep>
                </q-step>
            </q-stepper>

            <div v-else class="column gap-2">
                <q-banner v-if="tripOptions.length === 0" rounded class="text-grey-9">
                    {{ t('publicBooking.noTrips') }}
                </q-banner>
                <q-banner v-if="ticketTypeOptions.length === 0" rounded class="text-grey-9">
                    {{ t('publicBooking.noTicketTypes') }}
                </q-banner>
            </div>
        </template>

        <PublicErrorCard v-else class="m-4" :message="errorMessage" :can-retry="isLoadFailed" :is-retrying="isLoading"
            @retry="load" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useForm } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import { bookingOptions, store } from '../actions/App/Http/Controllers/Api/PublicBookingController';
import { show } from '../routes/api/public/programs';
import AppArrivalNotice from '../components/molecules/AppArrivalNotice.vue';
import PublicBookingSummary from '../components/molecules/PublicBookingSummary.vue';
import PublicErrorCard from '../components/molecules/PublicErrorCard.vue';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import PublicBookingResult from '../components/public-program/PublicBookingResult.vue';
import PublicProgramBanner from '../components/public-program/PublicProgramBanner.vue';
import PublicProgramBookingContactStep from '../components/public-program/PublicProgramBookingContactStep.vue';
import PublicProgramBookingTicketsStep from '../components/public-program/PublicProgramBookingTicketsStep.vue';
import PublicProgramBookingTripStep from '../components/public-program/PublicProgramBookingTripStep.vue';
import { JsonRequestError, requestErrorStatus, SessionChangedError } from '../services/http.client';
import { fetchPublicJson, postPublicJson } from '../services/publicApi';
import { useCustomerPrefill } from '../composables/useCustomerPrefill';
import { useCustomerSession } from '../composables/useCustomerSession';
import { RECOVERY_LIMIT_MS, usePublicBookingRequest } from '../composables/usePublicBookingRequest';
import { usePublicBookingSteps } from '../composables/usePublicBookingSteps';
import { usePublicPageTitle } from '../composables/usePublicPageTitle';
import { useSentence } from '../composables/useSentence';
import { cleanText } from '../utilities/clean-text';
import { describeError } from '../utilities/describe-error';
import { programBannerUrlFromUrl } from '../utilities/program-banner-url';
import { GUEST_ANSWER_MAX_LENGTH, validateBookingCustomAnswers } from '../utilities/program-booking-questions';
import { publicBookingTripHasAvailability } from '../utilities/public-booking-filters';
import { isComingBooking } from '../utilities/public-booking-status';
import { keepPublicBooking, readKeptPublicBooking } from '../utilities/public-booking-storage';
import {
    countedTicketQuantities,
    hasTooManyTickets,
    validatePublicBookingTickets,
    type TicketQuantityEntry,
} from '../utilities/public-booking-validation';
import { offeredTicketTypes } from '../utilities/trip-ticket-constraints';
import {
    formatTicketSummary,
    formatTicketTypePrice as formatTicketTypePriceUtil,
} from '../utilities/ticket-type-display';
import {
    createPublicBookingContactFormSchema,
    type PublicBookingContactFormValues,
} from '../models/public-booking/public-booking.validation';
import { createQuasarFieldBinder, refusalOf, type RefusedFields } from '../validation/quasar-vee-fields';
import { DEFAULT_COUNTRY_CODE } from '../composables/useCountryOptions';
import type {
    BookingOptionsPayload,
    BookingTicketTypeOption,
    BookingTripOption,
    CreatedBookingPayload,
} from '../models/public-booking/public-booking.types';

const props = defineProps<{
    identifier: string;
}>();

type PublicProgram = {
    id?: string;
    name?: string;
    description?: string;
    banner_url?: string | null;
    start_date?: string;
    end_date?: string;
    timezone?: string;
};

const { t, locale } = useI18n();
const { customer, isKnown: isCustomerKnown, waitUntilKnown } = useCustomerSession();
const { sent: sentRequest, isFrom, start: startRequest, findBooking } = usePublicBookingRequest();
const { prefill, loadPrefill, forgetPrefill } = useCustomerPrefill(() => props.identifier);
const {
    requestedTripId,
    requestedBookingId,
    requestedStep,
    goToNextStep,
    goBackToStep,
    showBooking,
    leaveBooking,
    startAnotherBooking,
} = usePublicBookingSteps();

const isLoading = ref(true);
const errorMessage = useSentence();
/** Until the next answer: the card stays while the guest tries again. */
const isLoadFailed = ref(false);
const program = ref<PublicProgram | null>(null);
usePublicPageTitle(() => (isLoading.value ? undefined : (program.value?.name ?? null)));

const bookingOptionsData = ref<BookingOptionsPayload | null>(null);

const STEP_COUNT = 3;

const isDescriptionOpen = ref(false);
const tripStepResetKey = ref(0);
/** Of the program whose data is there, empty while it loads. */
const loadedIdentifier = ref('');
const isReady = computed(() => loadedIdentifier.value !== '' && loadedIdentifier.value === props.identifier);
/** Shown at the first step, where the address no longer has it. */
const lastTripId = ref('');
const selectedTripId = computed(() => requestedTripId.value || lastTripId.value);
const selectedTripProductId = ref('');
const selectedTripDateYmd = ref('');
const ticketQuantities = ref<Record<string, TicketQuantityEntry>>({});
const countedQuantities = computed(() => countedTicketQuantities(ticketQuantities.value));
const submitError = useSentence();
const showsTicketErrors = ref(false);
const noticeKey = ref<'' | 'publicBooking.tripNoLongerOffered' | 'publicBooking.bookingNoLongerShown'>('');
const bookings = ref<CreatedBookingPayload[]>([]);
const createdBooking = computed(
    (): CreatedBookingPayload | null => bookings.value.find(({ id }) => id === requestedBookingId.value) ?? null,
);
/** Email of the account that the contact and the bookings belong to, null without one, undefined while unknown. */
const account = ref<string | null | undefined>();
const customAnswers = ref<string[]>([]);
/** Contact fields and questions that the guest filled, chose or erased: nothing else fills them. */
const changedFields = ref<string[]>([]);
/** By the server, by contact field or question. */
const refusedFields = ref<RefusedFields>({});
const showsAnswerErrors = ref(false);

const BLANK_CONTACT = {
    contact_name: '',
    contact_email: '',
    contact_phone: '',
    country: DEFAULT_COUNTRY_CODE,
};
const CONTACT_FIELDS = ['contact_name', 'contact_email', 'contact_phone', 'country'] as const;
/** Made again when the guest changes the language, which its messages are in. */
const contactSchema = computed(() => createPublicBookingContactFormSchema(t));
const {
    handleSubmit,
    defineField,
    isSubmitting,
    resetForm,
    values: contactValues,
    validateField,
} = useForm<PublicBookingContactFormValues>({
    validationSchema: contactSchema,
    initialValues: BLANK_CONTACT,
});

const quasarField = createQuasarFieldBinder(defineField, refusedFields);
const [contactName, contactNameProps] = quasarField('contact_name');
const [contactEmail, contactEmailProps] = quasarField('contact_email');
const [contactPhone, contactPhoneProps] = quasarField('contact_phone');
const [country, countryProps] = quasarField('country');

const tripOptions = computed((): BookingTripOption[] => bookingOptionsData.value?.trips ?? []);
const programTimezone = computed(
    () => String(program.value?.timezone ?? 'America/Toronto').trim() || 'America/Toronto',
);
const ticketTypeOptions = computed((): BookingTicketTypeOption[] => bookingOptionsData.value?.ticket_types ?? []);
const customQuestions = computed((): string[] => bookingOptionsData.value?.booking_questions ?? []);
const answerValidation = computed(() =>
    validateBookingCustomAnswers({
        questions: customQuestions.value,
        answers: customAnswers.value,
        maxLength: GUEST_ANSWER_MAX_LENGTH,
        t,
    }),
);
/** What was typed shows its error at once, an empty field only when the guest books. */
const customAnswerErrors = computed((): Record<number, string> => ({
    ...Object.fromEntries(
        customQuestions.value.flatMap((question, index) => {
            const refusal = refusalOf(refusedFields.value, question, customAnswers.value[index]);
            return refusal === undefined ? [] : [[index, refusal]];
        }),
    ),
    ...Object.fromEntries(
        Object.entries(answerValidation.value.errors).filter(
            ([index]) => showsAnswerErrors.value || customAnswers.value[Number(index)]?.trim(),
        ),
    ),
}));
const programBannerSrc = computed((): string =>
    programBannerUrlFromUrl(program.value?.banner_url),
);

const hasBookingFlow = computed(
    () => tripOptions.value.length > 0 && ticketTypeOptions.value.length > 0,
);

const selectedTrip = computed((): BookingTripOption | undefined =>
    tripOptions.value.find((x) => String(x.id) === selectedTripId.value && publicBookingTripHasAvailability(x)),
);

/** Quantities chosen for another trip stay in the form: only those of these types count. */
const tripTicketTypeOptions = computed((): BookingTicketTypeOption[] =>
    offeredTicketTypes(ticketTypeOptions.value, selectedTrip.value?.ticket_constraints),
);

const isTooMany = computed(() =>
    hasTooManyTickets({
        ticketTypeOptions: tripTicketTypeOptions.value,
        ticketQuantities: ticketQuantities.value,
        freeSeats: selectedTrip.value?.remaining_capacity ?? null,
        maxPerBooking: selectedTrip.value?.ticket_constraints?.max_per_booking,
    }),
);

/** What the guest chose so far, null before the trip. */
const chosenSummary = computed(() =>
    selectedTrip.value === undefined
        ? null
        : {
              productName: selectedTrip.value.product_name,
              departureAt: String(selectedTrip.value.scheduled_departure_at),
              timezone: programTimezone.value,
              ticketSummary: isTooMany.value
                  ? ''
                  : formatTicketSummary(tripTicketTypeOptions.value, countedQuantities.value),
          },
);
const chosenPrice = computed(() =>
    isTooMany.value ? null : { ticketTypes: tripTicketTypeOptions.value, quantities: countedQuantities.value },
);

const ticketValidationState = computed(() =>
    validatePublicBookingTickets({
        ticketTypeOptions: tripTicketTypeOptions.value,
        ticketQuantities: ticketQuantities.value,
        selectedTrip: selectedTrip.value,
        t,
    }),
);

const step2TicketErrors = computed(() => ticketValidationState.value.errors);

const canAccessStep2 = computed(() => selectedTrip.value !== undefined);
const canAccessStep3 = computed(() => canAccessStep2.value && ticketValidationState.value.canContinue);
/** The furthest step that the address asks for and that the choices allow. */
const step = computed((): number => {
    if (requestedStep.value === 1 || !hasBookingFlow.value || !canAccessStep2.value) {
        return 1;
    }
    return requestedStep.value === 3 && canAccessStep3.value ? 3 : 2;
});
/** Null while the program loads. */
const currentView = computed(() => (isReady.value ? (createdBooking.value?.id ?? step.value) : null));

function formatTicketTypePrice(tt: BookingTicketTypeOption): string {
    return formatTicketTypePriceUtil(tt, String(locale.value), t);
}

function applyBookingOptions(
    options: BookingOptionsPayload,
    quantities: Record<string, TicketQuantityEntry>,
    answers: Record<string, string>,
): void {
    bookingOptionsData.value = options;
    ticketQuantities.value = Object.fromEntries(
        options.ticket_types.map(({ id }) => [id, quantities[id] === undefined ? 0 : quantities[id]]),
    );
    customAnswers.value = customQuestions.value.map((question) => answers[question] ?? '');
}

function answersByQuestion(): Record<string, string> {
    return Object.fromEntries(
        customQuestions.value.map((question, index) => [question, String(customAnswers.value[index] ?? '')]),
    );
}

async function fetchBookingOptions(): Promise<BookingOptionsPayload> {
    const { data } = (await fetchPublicJson(bookingOptions.url(props.identifier))) as { data?: BookingOptionsPayload };
    if (!data) {
        throw new Error('No booking options');
    }
    return data;
}

/** Whoever fills the form, or the customer signed in while it is empty. */
function currentGuest() {
    return {
        name: String(contactName.value || customer.value?.name || ''),
        email: String(contactEmail.value || customer.value?.email || ''),
        account: account.value,
    };
}

/**
 * Shows the booking of the request without an answer, if it made one. Before anything that would mislead the guest
 * meanwhile: the seats of this booking look taken by someone else, and another try can be refused before the server
 * looks for it.
 *
 * @returns false without a booking of this guest, or without an answer
 */
async function recoverBooking(): Promise<boolean> {
    if (!isFrom(currentGuest())) {
        return false;
    }
    const booking = await findBooking();
    if (booking === null || !isFrom(currentGuest())) {
        return false;
    }
    await finishBooking(booking, true);
    return true;
}

/** Seats go and trips leave while the guest chooses. Without an answer, what is there stays. */
async function refreshBookingOptions(): Promise<void> {
    if (!isSubmitting.value && (await recoverBooking())) {
        return;
    }
    const { identifier } = props;
    try {
        const options = await fetchBookingOptions();
        if (isReady.value && identifier === props.identifier) {
            applyBookingOptions(options, ticketQuantities.value, answersByQuestion());
        }
    } catch {
        // The server checks everything again when the guest books.
    }
}

async function load(): Promise<void> {
    const { identifier } = props;
    isLoading.value = true;
    loadedIdentifier.value = '';
    program.value = null;
    sentRequest.value = null;
    bookingOptionsData.value = null;
    noticeKey.value = '';
    submitError.value = '';
    refusedFields.value = {};
    forgetPrefill();
    resetTripFilters();

    const [programResult, optionsResult] = await Promise.allSettled([
        fetchPublicJson(show.url(identifier)) as Promise<{ data?: PublicProgram }>,
        fetchBookingOptions(),
    ]);
    if (identifier !== props.identifier) {
        return;
    }

    errorMessage.value = '';
    isLoadFailed.value = false;
    if (programResult.status === 'rejected') {
        const isMissing = requestErrorStatus(programResult.reason) === 404;
        isLoadFailed.value = !isMissing;
        errorMessage.value = () =>
            isMissing ? t('publicProgram.notFound') : describeError(programResult.reason, t('publicProgram.loadFailed'));
    } else if (!programResult.value.data) {
        errorMessage.value = () => t('publicProgram.notFound');
    } else if (optionsResult.status === 'rejected') {
        isLoadFailed.value = true;
        errorMessage.value = () => describeError(optionsResult.reason, t('publicBooking.loadOptionsError'));
    } else {
        program.value = programResult.value.data;
        restoreBooking(optionsResult.value);
        if (createdBooking.value === null && sentRequest.value !== null) {
            await waitUntilKnown(RECOVERY_LIMIT_MS);
            if (identifier !== props.identifier) {
                return;
            }
            followAccount();
            await recoverBooking();
        }
        if (identifier !== props.identifier) {
            return;
        }
        loadedIdentifier.value = identifier;
    }

    isLoading.value = false;
}

const keptProgramId = (): string => program.value?.id ?? props.identifier;

function restoreBooking(options: BookingOptionsPayload): void {
    const kept = readKeptPublicBooking(keptProgramId());
    account.value = kept?.account;
    lastTripId.value = requestedTripId.value || (kept?.tripId ?? '');
    bookings.value = kept?.bookings ?? [];
    changedFields.value = kept?.changedFields ?? [];
    sentRequest.value = kept?.sentRequest ?? null;
    setContact(kept?.contact ?? BLANK_CONTACT);
    applyBookingOptions(options, kept?.ticketQuantities ?? {}, kept?.answers ?? {});
}

function keepBooking(): void {
    keepPublicBooking(keptProgramId(), {
        account: account.value,
        tripId: selectedTripId.value,
        ticketQuantities: countedQuantities.value,
        contact: {
            contact_name: String(contactName.value ?? ''),
            contact_email: String(contactEmail.value ?? ''),
            contact_phone: String(contactPhone.value ?? ''),
            country: String(country.value ?? ''),
        },
        answers: answersByQuestion(),
        changedFields: changedFields.value,
        sentRequest: sentRequest.value,
        bookings: bookings.value,
    });
}

/** What was typed earlier shows its error at once, an empty field only when the guest books. */
function setContact(contact: typeof BLANK_CONTACT): void {
    const filledFields = CONTACT_FIELDS.filter((field) => contact[field] !== '');
    resetForm({ values: contact, touched: Object.fromEntries(filledFields.map((field) => [field, true])) });
    // The schema turns an empty phone number into null, which the field refuses.
    contactPhone.value = contact.contact_phone;
    // The reset ends on the next tick, with a validation that shows nothing.
    void nextTick(() => Promise.all(filledFields.map((field) => validateField(field))));
}

function eraseContact(): void {
    setContact(BLANK_CONTACT);
    customAnswers.value = customQuestions.value.map(() => '');
    showsAnswerErrors.value = false;
    changedFields.value = [];
}

function markChanged(field: string): void {
    if (!changedFields.value.includes(field)) {
        changedFields.value.push(field);
    }
}

function changeAnswers(answers: string[]): void {
    customQuestions.value.forEach((question, index) => {
        if (answers[index] !== customAnswers.value[index]) {
            markChanged(question);
        }
    });
    customAnswers.value = answers;
}

function resetTripFilters(): void {
    tripStepResetKey.value += 1;
    selectedTripProductId.value = '';
    selectedTripDateYmd.value = '';
}

function stepProgress(current: number): string {
    return t('publicBooking.stepProgress', { current: String(current), total: String(STEP_COUNT) });
}

function doneCaption(name: number): string | undefined {
    return step.value > name ? t('publicBooking.stepDone') : undefined;
}

/** Shows a new step or the final page from its top, and moves the focus there: the control that had it is gone. */
async function openView(): Promise<void> {
    submitError.value = '';
    isDescriptionOpen.value = false;
    await nextTick();
    const titleId = createdBooking.value === null ? `booking-step-${step.value}-title` : 'booking-result-title';
    document.getElementById(titleId)?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
}

function goToTicketsStep(tripId: string): void {
    const id = tripId.trim();
    if (id.length > 0) {
        void goToNextStep(2, id);
    }
}

function goToContactStep(): void {
    if (canAccessStep3.value) {
        void goToNextStep(3, selectedTripId.value);
    }
}

const book = handleSubmit(async (values) => {
    if (answerValidation.value.customFieldMap === null) {
        return;
    }
    const trip = selectedTrip.value;
    if (trip === undefined) {
        submitError.value = () => t('publicBooking.selectTripFirst');
        return;
    }

    const quantities = Object.fromEntries(
        tripTicketTypeOptions.value.map(({ id }) => [id, countedQuantities.value[id] ?? 0]),
    );

    const token = startRequest(currentGuest());
    const payload: Record<string, unknown> = {
        guest_token: token,
        trip_id: String(trip.id),
        ticket_quantities: quantities,
        contact_name: String(values.contact_name).trim(),
        contact_email: String(values.contact_email).trim(),
        contact_phone: values.contact_phone,
        country: String(values.country).trim().toUpperCase(),
        locale: String(locale.value) === 'fr' ? 'fr' : 'en',
    };

    if (customQuestions.value.length > 0) {
        payload.custom_answers = customQuestions.value.map((_, index) => cleanText(String(customAnswers.value[index])));
    }

    // Kept before it leaves: the guest may reload the page before the answer.
    keepBooking();
    /** Not for another program, another guest, or a booking recovered meanwhile. */
    const isWaiting = (): boolean => sentRequest.value?.token === token && isFrom(currentGuest());

    try {
        const j = await postPublicJson(store.url(props.identifier), payload);
        if (!isWaiting()) {
            return;
        }
        if (j && typeof j === 'object' && 'data' in j && (j as { data: unknown }).data) {
            const { was_already_made, ...booking } = (j as { data: CreatedBookingPayload & { was_already_made: boolean } }).data;
            await finishBooking(booking, was_already_made);
        } else {
            submitError.value = () => t('publicBooking.bookFailed');
        }
    } catch (error) {
        // Whatever the error, an earlier try may have booked, even one that the browser sent by itself.
        if ((requestErrorStatus(error) !== null && (await recoverBooking())) || !isWaiting()) {
            return;
        }
        if (!(error instanceof JsonRequestError && showRefusedFields(error.fieldErrors))) {
            // Only the program can be missing: a trip or a ticket type that is gone is a refused field.
            submitError.value = () =>
                requestErrorStatus(error) === 404
                    ? t('publicBooking.programClosed')
                    : error instanceof SessionChangedError
                      ? t('publicBooking.sessionChanged')
                      : describeError(error, t('publicBooking.bookFailed'));
        }
    }
});

/** Shows what the server refused next to its field. False when a part of it has no field here. */
function showRefusedFields(errors: Record<string, string[]>): boolean {
    let hasFieldForAll = Object.keys(errors).length > 0;
    for (const [key, [message]] of Object.entries(errors)) {
        const field = CONTACT_FIELDS.find((name) => name === key);
        const answerIndex = Number(/^custom_answers\.(\d+)$/.exec(key)?.[1]);
        const question = customQuestions.value[answerIndex];
        if (field !== undefined) {
            refusedFields.value[field] = { value: contactValues[field], message };
        } else if (question !== undefined) {
            refusedFields.value[question] = { value: customAnswers.value[answerIndex], message };
        } else {
            hasFieldForAll = false;
        }
    }
    return hasFieldForAll;
}

/** Shows the errors of the contact and of the questions together. */
async function onContactSubmit(event?: Event): Promise<void> {
    submitError.value = '';
    refusedFields.value = {};
    showsAnswerErrors.value = true;
    await book(event);
}

function normalizeEmail(email: string): string {
    return cleanText(email).toLowerCase();
}

/**
 * The guest may have left the page, or gone back, before the answer. The form stays for another try when the booking
 * ended before they saw it.
 */
async function finishBooking(booking: CreatedBookingPayload, isToCheck: boolean): Promise<void> {
    const guest_token = sentRequest.value?.token;
    sentRequest.value = null;
    bookings.value = [...bookings.value, { ...booking, guest_token, is_to_check: isToCheck }];
    if (!hasLeft) {
        await showBooking(booking.id);
    }
    if (isComingBooking(booking)) {
        lastTripId.value = '';
        ticketQuantities.value = {};
        eraseContact();
        // The booking just made is now the last one.
        forgetPrefill();
    }
    keepBooking();
}

function updateBooking(booking: CreatedBookingPayload): void {
    bookings.value = bookings.value.map((kept) =>
        kept.id === booking.id
            ? {
                  ...booking,
                  guest_token: kept.guest_token,
                  // A new address may be the change that was missing.
                  is_to_check: kept.is_to_check && booking.contact_email === kept.contact_email,
              }
            : kept,
    );
}

function onBookAnother(): void {
    resetTripFilters();
    void startAnotherBooking();
}

let hasLeft = false;
onBeforeUnmount(() => {
    hasLeft = true;
});

watch(
    () => props.identifier,
    () => {
        void load();
    },
    { immediate: true },
);

watch(requestedTripId, (id) => {
    if (id !== '') {
        lastTripId.value = id;
    }
});

/** Another guest of this device must not see the contact and the bookings of the one before. */
function followAccount(): void {
    if (!isCustomerKnown.value) {
        return;
    }
    const current = customer.value === null ? null : normalizeEmail(customer.value.email);
    if (account.value !== undefined && account.value !== current) {
        /** Typed before signing in with this address. */
        const isOwn = (email: string): boolean => account.value === null && normalizeEmail(email) === current;
        if (!isOwn(contactEmail.value)) {
            eraseContact();
        }
        bookings.value = bookings.value.filter((booking) => isOwn(booking.contact_email));
    }
    account.value = current;
}

watch([isReady, isCustomerKnown, customer], () => {
    if (isReady.value) {
        followAccount();
    }
});

/** Booking with the address of the account skips the confirmation email. */
watch([currentView, customer], () => {
    if (currentView.value === 3 && customer.value !== null && !contactEmail.value && !contactName.value) {
        contactName.value = customer.value.name;
        contactEmail.value = customer.value.email;
    }
});

/** From the step before the contact, so that the answer is often there when the contact shows. */
watch([currentView, () => customer.value?.email], ([view, email]) => {
    if ((view === 2 || view === 3) && email !== undefined && prefill.value === null) {
        void loadPrefill();
    }
});

/** The answer may come while the guest types: it fills only what they left alone. */
watch([currentView, prefill, customQuestions, isSubmitting], () => {
    if (currentView.value !== 3 || prefill.value === null || isSubmitting.value) {
        return;
    }
    const { phone, country: lastCountry, answers } = prefill.value;
    const isUnchanged = (field: string): boolean => !changedFields.value.includes(field);
    if (phone !== null && !contactPhone.value && isUnchanged('contact_phone')) {
        contactPhone.value = phone;
    }
    if (lastCountry !== null && country.value === DEFAULT_COUNTRY_CODE && isUnchanged('country')) {
        country.value = lastCountry;
    }
    customAnswers.value = customQuestions.value.map((question, index) => {
        const current = customAnswers.value[index] ?? '';
        return current === '' && isUnchanged(question) ? (answers[question] ?? '') : current;
    });
});

watch(
    [
        account,
        selectedTripId,
        ticketQuantities,
        contactName,
        contactEmail,
        contactPhone,
        country,
        customAnswers,
        changedFields,
        sentRequest,
        bookings,
    ],
    () => {
        if (isReady.value) {
            keepBooking();
        }
    },
    { deep: true },
);

/** Brings the address back to what the page shows, when it cannot show what the address asks for. */
watch([isReady, requestedBookingId, createdBooking, requestedStep, step], () => {
    if (!isReady.value || createdBooking.value !== null) {
        return;
    }
    if (requestedBookingId.value !== '') {
        noticeKey.value = 'publicBooking.bookingNoLongerShown';
        void leaveBooking();
    } else if (requestedStep.value > step.value) {
        if (!canAccessStep2.value) {
            noticeKey.value = 'publicBooking.tripNoLongerOffered';
        }
        void goBackToStep(step.value);
    }
});

watch(
    currentView,
    (view, previousView) => {
        if (view === null) {
            return;
        }
        if (view !== 1) {
            noticeKey.value = '';
        }
        showsTicketErrors.value =
            view === 2 && (previousView === 3 || Object.values(countedQuantities.value).some((quantity) => quantity > 0));
        if (previousView !== null) {
            void openView();
            if (createdBooking.value === null) {
                void refreshBookingOptions();
            }
        }
    },
    { flush: 'post' },
);
</script>

<style scoped>
.public-booking-stepper :deep(.q-stepper__step-inner) {
    padding-inline: 0;
}

.public-booking-stepper :deep(.q-stepper__header) {
    flex-wrap: nowrap;
}

/* Only for a screen reader: the check mark already shows it. */
.public-booking-stepper :deep(.q-stepper__caption) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
}

/* A phone, upright or on its side. */
@media (max-width: 599.98px), (max-height: 499.98px) {
    .public-booking-stepper :deep(.q-stepper__tab) {
        min-height: 48px;
        padding: 4px 16px;
    }

    .public-booking-stepper :deep(.q-stepper__step-inner) {
        padding-block: 12px;
    }
}

/* Too narrow for three names: only the current step shows its own, the others keep theirs for a screen reader. */
@media (max-width: 599.98px) {
    .public-booking-stepper :deep(.q-stepper__tab:not(.q-stepper__tab--active) .q-stepper__label) {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }

    .public-booking-stepper :deep(.q-stepper__tab:not(.q-stepper__tab--active) .q-stepper__dot) {
        margin-right: 0;
    }

    /* The line to the next step normally starts from the name. */
    .public-booking-stepper :deep(.q-stepper__tab:not(.q-stepper__tab--active, :last-child) .q-stepper__dot::after) {
        display: block;
    }
}
</style>
