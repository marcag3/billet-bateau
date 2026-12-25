<template>
    <q-page class="max-w-[600px] mx-auto">
        <div v-if="isLoading" class="row justify-center p-4">
            <q-spinner color="primary" size="48px" />
        </div>

        <template v-else-if="program">
            <PublicProgramBanner v-model:is-description-open="isDescriptionOpen" :name="program.name"
                :description="program.description" :image-url="programBannerSrc" />

            <section v-if="createdBooking" class="row justify-center py-3 sm:py-12">
                <q-card class="full-width" style="max-width: 560px;" flat bordered>
                    <q-card-section class="column items-center text-center gap-2">
                        <q-icon :name="holdDeadline ? 'mark_email_unread' : 'check_circle'"
                            :color="holdDeadline ? 'primary' : 'positive'" size="52px" />
                        <h2 id="booking-result-title" tabindex="-1" class="text-h5 text-weight-bold m-0! outline-none!">
                            {{ t(holdDeadline ? 'publicBooking.pendingTitle' : 'publicBooking.successTitle') }}
                        </h2>
                        <AppAlertBanner v-if="holdDeadline" variant="warning" class="mb-2">
                            {{
                                t('publicBooking.pendingBody', {
                                    email: createdBooking.contact_email,
                                    time: holdDeadline,
                                })
                            }}
                        </AppAlertBanner>
                        <p v-if="!holdDeadline && createdBooking.contact_email" class="text-body2 text-grey-9">
                            {{
                                t('publicBooking.successEmailSent', {
                                    email: createdBooking.contact_email,
                                })
                            }}
                        </p>
                        <PublicBookingSummary v-if="createdSummary" class="full-width" is-compact :booking="createdSummary"
                            :price="{ ticketTypes: createdBooking.ticket_types, quantities: createdBooking.ticket_quantities }" />
                        <AppArrivalNotice v-if="createdSummary" class="full-width"
                            :departure-at="createdSummary.departureAt" :timezone="createdSummary.timezone" />
                        <q-btn color="primary" no-caps data-testid="book-another" :label="t('publicBooking.bookAnother')" @click="onBookAnother" />
                    </q-card-section>
                </q-card>
            </section>

            <q-stepper v-else-if="hasBookingFlow" v-model="step" animated flat bordered header-nav
                class="public-booking-stepper">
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
                        :ticket-errors="step2TicketErrors" :can-continue="canAccessStep3"
                        :ticket-type-options="tripTicketTypeOptions" :format-ticket-type-price="formatTicketTypePrice"
                        :selected-trip="selectedTrip" @back="step = 1" @continue="goToContactStep">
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
                        :country-props="countryProps" :submit-error="submitError" v-model:custom-answers="customAnswers"
                        :custom-questions="customQuestions" :custom-answer-errors="customAnswerErrors"
                        :is-submitting="isSubmitting" :can-submit="canSubmitContactStep" @back="step = 2"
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

        <PublicErrorCard v-else class="m-4" :message="errorMessage" :can-retry="isLoadFailed" @retry="load" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useForm } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import { bookingOptions, store } from '../actions/App/Http/Controllers/Api/PublicBookingController';
import { show } from '../routes/api/public/programs';
import AppArrivalNotice from '../components/molecules/AppArrivalNotice.vue';
import PublicBookingSummary from '../components/molecules/PublicBookingSummary.vue';
import PublicErrorCard from '../components/molecules/PublicErrorCard.vue';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import PublicProgramBanner from '../components/public-program/PublicProgramBanner.vue';
import PublicProgramBookingContactStep from '../components/public-program/PublicProgramBookingContactStep.vue';
import PublicProgramBookingTicketsStep from '../components/public-program/PublicProgramBookingTicketsStep.vue';
import PublicProgramBookingTripStep from '../components/public-program/PublicProgramBookingTripStep.vue';
import {
    PublicApiRequestError,
    fetchPublicJson,
    postPublicJson,
    publicApiErrorStatus,
} from '../services/publicApi';
import { useCustomerSession } from '../composables/useCustomerSession';
import { toPublicBookingPreview } from '../composables/usePublicBookingPreview';
import { formatIsoInTimezone } from '../utilities/program-timezone-datetime';
import { programBannerUrlFromUrl } from '../utilities/program-banner-url';
import { validatePublicBookingTickets } from '../utilities/public-booking-validation';
import { offeredTicketTypes } from '../utilities/trip-ticket-constraints';
import {
    formatTicketSummary,
    formatTicketTypePrice as formatTicketTypePriceUtil,
} from '../utilities/ticket-type-display';
import {
    createPublicBookingContactFormSchema,
    type PublicBookingContactFormValues,
} from '../models/public-booking/public-booking.validation';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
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
const { customer } = useCustomerSession();

const isLoading = ref(true);
const errorMessage = ref('');
const isLoadFailed = ref(false);
const program = ref<PublicProgram | null>(null);

const bookingOptionsData = ref<BookingOptionsPayload | null>(null);

const STEP_COUNT = 3;

const isDescriptionOpen = ref(false);
const step = ref(1);
const tripStepResetKey = ref(0);
const selectedTripId = ref('');
const selectedTripProductId = ref('');
const selectedTripDateYmd = ref('');
const ticketQuantities = ref<Record<string, number>>({});
const submitError = ref('');
const createdBooking = ref<CreatedBookingPayload | null>(null);
const customAnswers = ref<string[]>([]);
const customAnswerErrors = ref<Record<number, string>>({});

const contactSchema = createPublicBookingContactFormSchema(t);
const { handleSubmit, defineField, meta, isSubmitting, resetForm } = useForm<PublicBookingContactFormValues>({
    validationSchema: contactSchema,
    initialValues: {
        contact_name: '',
        contact_email: '',
        contact_phone: '',
        country: DEFAULT_COUNTRY_CODE,
    },
});

const quasarField = createQuasarFieldBinder(defineField);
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
const programBannerSrc = computed((): string =>
    programBannerUrlFromUrl(program.value?.banner_url),
);

const hasBookingFlow = computed(
    () => tripOptions.value.length > 0 && ticketTypeOptions.value.length > 0,
);

const selectedTrip = computed((): BookingTripOption | undefined =>
    tripOptions.value.find((x) => String(x.id) === selectedTripId.value),
);

/** Quantities chosen for another trip stay in the form: only those of these types count. */
const tripTicketTypeOptions = computed((): BookingTicketTypeOption[] =>
    offeredTicketTypes(ticketTypeOptions.value, selectedTrip.value?.ticket_constraints),
);

/** What the guest chose so far, null before the trip. */
const chosenSummary = computed(() =>
    selectedTrip.value === undefined
        ? null
        : {
              productName: selectedTrip.value.product_name,
              departureAt: String(selectedTrip.value.scheduled_departure_at),
              timezone: programTimezone.value,
              ticketSummary: formatTicketSummary(tripTicketTypeOptions.value, ticketQuantities.value),
          },
);
const chosenPrice = computed(() => ({
    ticketTypes: tripTicketTypeOptions.value,
    quantities: ticketQuantities.value,
}));

/** The booking as the server made it: its prices and its trip may have changed since the page loaded. */
const createdSummary = computed(() =>
    createdBooking.value === null ? null : toPublicBookingPreview(createdBooking.value.summary),
);

/** Local time until which the seats are held, empty once the booking is confirmed. */
const holdDeadline = computed((): string => {
    const expiresAt = createdBooking.value?.confirmation_expires_at;
    return expiresAt == null
        ? ''
        : formatIsoInTimezone(
              expiresAt,
              programTimezone.value,
              String(locale.value) === 'fr' ? 'fr-CA' : String(locale.value),
              { timeStyle: 'short' },
          );
});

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
const canSubmitContactStep = computed(() => {
    if (!meta.value.valid) {
        return false;
    }

    return customQuestions.value.every((_, index) => {
        const answer = customAnswers.value[index];
        return typeof answer === 'string' && answer.trim().length > 0;
    });
});

function formatTicketTypePrice(tt: BookingTicketTypeOption): string {
    return formatTicketTypePriceUtil(tt, String(locale.value), t);
}

function initTicketQuantities(types: BookingTicketTypeOption[]): void {
    const m: Record<string, number> = {};
    for (const tt of types) {
        m[String(tt.id)] = 0;
    }
    ticketQuantities.value = m;
}

async function loadBookingOptionsOnly(): Promise<void> {
    try {
        const path = bookingOptions.url(props.identifier);
        const j = await fetchPublicJson(path);
        if (j && typeof j === 'object' && 'data' in j && (j as { data: unknown }).data) {
            const d = (j as { data: BookingOptionsPayload }).data;
            bookingOptionsData.value = d;
            initTicketQuantities(d.ticket_types);
            const questions = Array.isArray(d.booking_questions) ? d.booking_questions : [];
            customAnswers.value = questions.map(() => '');
            customAnswerErrors.value = {};
        } else {
            bookingOptionsData.value = null;
            customAnswers.value = [];
            customAnswerErrors.value = {};
        }
    } catch {
        bookingOptionsData.value = null;
        customAnswers.value = [];
        customAnswerErrors.value = {};
    }
}

async function load(): Promise<void> {
    isLoading.value = true;
    errorMessage.value = '';
    isLoadFailed.value = false;
    program.value = null;
    bookingOptionsData.value = null;
    createdBooking.value = null;
    step.value = 1;
    tripStepResetKey.value += 1;
    selectedTripId.value = '';
    selectedTripProductId.value = '';
    selectedTripDateYmd.value = '';
    submitError.value = '';
    resetForm();

    const [pRes, oRes] = await Promise.allSettled([
        fetchPublicJson(show.url(props.identifier)),
        fetchPublicJson(bookingOptions.url(props.identifier)),
    ]);

    if (pRes.status === 'fulfilled') {
        const j = pRes.value;
        if (j && typeof j === 'object' && 'data' in j && (j as { data: unknown }).data) {
            program.value = (j as { data: PublicProgram }).data;
        } else {
            program.value = null;
            errorMessage.value = t('publicProgram.notFound');
        }
    } else {
        program.value = null;
        isLoadFailed.value = publicApiErrorStatus(pRes.reason) !== 404;
        errorMessage.value = t(isLoadFailed.value ? 'publicProgram.loadFailed' : 'publicProgram.notFound');
    }

    if (oRes.status === 'fulfilled') {
        const j = oRes.value;
        if (j && typeof j === 'object' && 'data' in j && (j as { data: unknown }).data) {
            const d = (j as { data: BookingOptionsPayload }).data;
            bookingOptionsData.value = d;
            initTicketQuantities(d.ticket_types);
            const questions = Array.isArray(d.booking_questions) ? d.booking_questions : [];
            customAnswers.value = questions.map(() => '');
            customAnswerErrors.value = {};
        }
    }

    isLoading.value = false;
}

function stepProgress(current: number): string {
    return t('publicBooking.stepProgress', { current: String(current), total: String(STEP_COUNT) });
}

function doneCaption(name: number): string | undefined {
    return step.value > name ? t('publicBooking.stepDone') : undefined;
}

/** Shows a new step or the final page from its top, and moves the focus there: the control that had it is gone. */
async function openView(): Promise<void> {
    isDescriptionOpen.value = false;
    await nextTick();
    const titleId = createdBooking.value === null ? `booking-step-${step.value}-title` : 'booking-result-title';
    document.getElementById(titleId)?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
}

function goToTicketsStep(tripId: string): void {
    const id = tripId.trim();
    if (id.length === 0) {
        return;
    }
    selectedTripId.value = id;
    step.value = 2;
}

function goToContactStep(): void {
    submitError.value = '';
    if (!canAccessStep3.value) {
        step.value = canAccessStep2.value ? 2 : 1;
        return;
    }

    prefillContact();
    step.value = 3;
}

const onContactSubmit = handleSubmit(async (values) => {
    submitError.value = '';
    const trip = selectedTrip.value;
    if (trip === undefined) {
        submitError.value = t('publicBooking.selectTripFirst');
        return;
    }

    const quantities: Record<string, number> = {};
    for (const tt of tripTicketTypeOptions.value) {
        const raw = ticketQuantities.value[String(tt.id)];
        const q = typeof raw === 'number' && !Number.isNaN(raw) ? Math.max(0, Math.floor(raw)) : 0;
        quantities[String(tt.id)] = q;
    }

    const payload: Record<string, unknown> = {
        trip_id: String(trip.id),
        ticket_quantities: quantities,
        contact_name: String(values.contact_name).trim(),
        contact_email: String(values.contact_email).trim(),
        contact_phone: values.contact_phone,
        country: String(values.country).trim().toUpperCase(),
        locale: String(locale.value) === 'fr' ? 'fr' : 'en',
    };

    if (customQuestions.value.length > 0) {
        const answerErrors: Record<number, string> = {};
        payload.custom_answers = customQuestions.value.map((question, index) => {
            const answer = String(customAnswers.value[index] ?? '').trim();
            if (answer.length === 0) {
                answerErrors[index] = t('publicBooking.customAnswerRequired', { question });
            }

            return answer;
        });
        customAnswerErrors.value = answerErrors;
        if (Object.keys(answerErrors).length > 0) {
            return;
        }
    } else {
        customAnswerErrors.value = {};
    }

    try {
        const j = await postPublicJson(store.url(props.identifier), payload);
        if (j && typeof j === 'object' && 'data' in j && (j as { data: unknown }).data) {
            createdBooking.value = (j as { data: CreatedBookingPayload }).data;
        } else {
            submitError.value = t('publicBooking.loadOptionsError');
        }
    } catch (e) {
        if (e instanceof PublicApiRequestError) {
            submitError.value = e.message.length > 0 ? e.message : t('publicBooking.loadOptionsError');
        } else {
            submitError.value = t('publicBooking.loadOptionsError');
        }
    }
});

/** Booking with the address of the account skips the confirmation email. */
function prefillContact(): void {
    if (customer.value !== null && !contactEmail.value && !contactName.value) {
        contactName.value = customer.value.name;
        contactEmail.value = customer.value.email;
    }
}

function onBookAnother(): void {
    createdBooking.value = null;
    step.value = 1;
    tripStepResetKey.value += 1;
    selectedTripId.value = '';
    selectedTripProductId.value = '';
    selectedTripDateYmd.value = '';
    submitError.value = '';
    customAnswerErrors.value = {};
    initTicketQuantities(ticketTypeOptions.value);
    resetForm();
    void loadBookingOptionsOnly();
}

watch(
    () => props.identifier,
    () => {
        void load();
    },
    { immediate: true },
);

watch([step, createdBooking], openView, { flush: 'post' });

watch(selectedTripId, (id) => {
    if (id.trim().length === 0 && step.value > 1) {
        step.value = 1;
    }
});

watch(step, (nextStep) => {
    if (nextStep >= 3 && !canAccessStep3.value) {
        step.value = canAccessStep2.value ? 2 : 1;
        return;
    }

    if (nextStep >= 2 && !canAccessStep2.value) {
        step.value = 1;
    }
});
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
