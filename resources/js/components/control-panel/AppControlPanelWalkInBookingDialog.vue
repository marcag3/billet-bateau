<template>
    <AppFormDialog v-model="openModel" aria-labelledby="walk-in-title" aria-describedby="walk-in-trip"
        :has-changes="hasChanges" :is-saving="isSaving">
        <!-- The padding keeps the focused field above the total. -->
        <q-card class="full-width scroll-pb-14" style="max-width: 520px">
            <q-card-section class="pb-0!">
                <h2 id="walk-in-title" class="text-h6 m-0">{{ t('programsControl.addWalkIn') }}</h2>
                <div id="walk-in-trip" class="text-body1 wrap-anywhere">
                    <template v-if="departure !== ''">
                        {{ t('programsControl.walkInTrip', { departure }) }}
                    </template>
                    <span role="status">
                        <template v-if="seatsLabel !== ''"> · {{ seatsLabel }}</template>
                    </span>
                    <div v-if="otherDayNotice !== ''" class="text-weight-medium">{{ otherDayNotice }}</div>
                </div>
            </q-card-section>

            <AppForm @submit="(event) => onSubmit(boardsByDefault, event)">
                <!-- Quasar keeps room for an error under each field, so a small gap is enough. -->
                <q-card-section class="column gap-1">
                    <AppTicketQuantityPicker
                        class="mb-3"
                        v-model:ticket-quantities="ticketQuantities"
                        :ticket-type-options="ticketTypeOptions"
                        :format-ticket-type-price="formatTicketTypePrice"
                        :ticket-errors="ticketValidation.errors"
                        :show-errors="wasSubmitted || isOverCapacity"
                        :maximum-reasons="maximumReasons"
                        :free-seats="freeSeats"
                    />
                    <AppTicketConstraintNotice
                        :constraints="ticketConstraints"
                        :quantities="countedQuantities"
                        :ticket-type-titles-by-id="ticketTypeTitlesById"
                    />

                    <AppGuestNameField
                        v-model="contactName"
                        v-bind="contactNameProps"
                        :label="t('publicBooking.contactName')"
                        :suggest-guests="suggestGuests"
                        @choose="fillContact"
                        @update:model-value="onNameTyped"
                    />
                    <q-input
                        v-model="contactEmail"
                        v-bind="contactEmailProps"
                        outlined
                        type="email"
                        autocomplete="off"
                        :label="t('publicBooking.contactEmailOptional')"
                    />
                    <q-input
                        v-model="contactPhone"
                        v-bind="contactPhoneProps"
                        outlined
                        type="tel"
                        autocomplete="off"
                        :label="t('publicBooking.contactPhoneOptional')"
                    />

                    <AppCountrySelect
                        v-model="country"
                        v-bind="countryProps"
                        :label="t('publicBooking.country')"
                    />

                    <AppBookingCustomQuestionsFields
                        v-if="bookingQuestions.length > 0"
                        v-model:answers="customAnswers"
                        :questions="bookingQuestions"
                        :errors="wasSubmitted ? answerValidation.errors : {}"
                    />

                    <!-- Next to the button that it blocks: the top of the form may be out of view. -->
                    <AppAlertBanner v-if="isUnavailable" variant="error" role="alert" class="mb-0!">
                        {{ unavailableReason }}
                    </AppAlertBanner>
                </q-card-section>

                <!-- Stays in view while the form scrolls. -->
                <div class="sticky bottom-0 z-1 bg-white">
                    <q-separator />
                    <div role="status" class="px-4 pt-2 text-subtitle1 text-weight-medium text-right">
                        {{ t('programsControl.walkInTotal', { total }) }}
                    </div>
                </div>

                <q-card-actions align="right" class="gap-y-2">
                    <q-btn v-close-popup flat no-caps class="min-h-11!" :label="t('common.cancel')" />
                    <!-- The main one is last, and Enter in a field triggers it. -->
                    <AppSubmitButton v-for="{ boards, isMain } in actions" :key="String(boards)" no-caps
                        class="min-h-11!" :outline="!isMain" :send-with="isMain ? undefined : () => onSubmit(boards)"
                        :label="boards ? t('programsControl.saveAndCheckIn') : t('common.save')"
                        :disable="isUnavailable" />
                </q-card-actions>
            </AppForm>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useForm, type GenericObject } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import { createWalkInBookingContactFormSchema } from '../../models/public-booking/public-booking.validation';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import { useBookingCustomAnswers } from '../../composables/useBookingCustomAnswers';
import { DEFAULT_COUNTRY_CODE } from '../../composables/useCountryOptions';
import type { GuestSuggestion } from '../../composables/useGuestSuggestions';
import { useFormBaseline } from '../../composables/useFormBaseline';
import {
    countedTicketQuantities,
    defaultTicketQuantities,
    hasTooManyTickets,
    ticketTypeMaximumReasons,
    validateWalkInBookingTickets,
    type TicketQuantityEntry,
} from '../../utilities/public-booking-validation';
import { cleanText } from '../../utilities/clean-text';
import { offeredTicketTypes, type StaffTripTicketConstraints } from '../../utilities/trip-ticket-constraints';
import { seatsFreeLabel } from '../../utilities/seat-labels';
import type { TripSeats } from '../../utilities/trip-seats';
import { formatTicketTotal } from '../../utilities/ticket-type-display';
import AppCountrySelect from '../molecules/AppCountrySelect.vue';
import AppBookingCustomQuestionsFields from '../molecules/AppBookingCustomQuestionsFields.vue';
import AppFormDialog from '../molecules/AppFormDialog.vue';
import AppGuestNameField from '../molecules/AppGuestNameField.vue';
import AppTicketConstraintNotice from '../molecules/AppTicketConstraintNotice.vue';
import AppTicketQuantityPicker from '../molecules/AppTicketQuantityPicker.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';
import AppForm from '../ui/AppForm.vue';
import AppSubmitButton from '../ui/AppSubmitButton.vue';

export type WalkInBookingConfirmPayload = {
    ticketQuantities: Record<string, number>;
    contactName: string;
    contactEmail: string | null;
    contactPhone: string | null;
    country: string;
    customFieldMap: Record<string, string>;
    /** Whether the guest boards at once. */
    boards: boolean;
};

const props = defineProps<{
    open: boolean;
    ticketTypeOptions: BookingTicketTypeOption[];
    formatTicketTypePrice: (tt: BookingTicketTypeOption) => string;
    bookingQuestions: string[];
    /** « 11 h », or the whole name of the trip when another one leaves at the same time. */
    departure: string;
    /** The date of a trip that is not today, else empty. Boarding is then not the main action. */
    otherDayNotice: string;
    /** Why the trip takes no more guests, empty while it does. */
    unavailableReason: string;
    /** Null once the trip is gone. */
    seats: TripSeats | null;
    /** What the trip accepts online: staff are only warned. */
    ticketConstraints: StaffTripTicketConstraints | null;
    /** The guests that the program knows, for the text typed as a name. */
    suggestGuests: (searchText: string) => GuestSuggestion[];
    /** Sells the seats, and returns whether the device saved the sale: the dialog only closes then. */
    onConfirm: (sale: WalkInBookingConfirmPayload) => Promise<boolean>;
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
}>();

const { t, locale } = useI18n();

const openModel = computed({
    get: () => props.open,
    set: (value: boolean) => emit('update:open', value),
});

const ticketQuantities = ref<Record<string, TicketQuantityEntry>>({});
const countedQuantities = computed(() => countedTicketQuantities(ticketQuantities.value));
const { answersByQuestion, customAnswers, answerValidation } = useBookingCustomAnswers(
    () => props.bookingQuestions,
);
const ticketTypeTitlesById = computed(() =>
    Object.fromEntries(props.ticketTypeOptions.map(({ id, title }) => [id, title])),
);

/** The guest of a trip of today is at the dock. */
const boardsByDefault = computed(() => props.otherDayNotice === '');
const actions = computed(() => [
    { boards: !boardsByDefault.value, isMain: false },
    { boards: boardsByDefault.value, isMain: true },
]);

const wasSubmitted = ref(false);
const isSaving = ref(false);
/** From the click, unless the sale is refused: a second tap sends nothing, and the new booking is not counted against itself. */
const isSent = ref(false);

const isUnavailable = computed(() => props.unavailableReason !== '' && !isSent.value);

const freeSeats = computed((): number | null =>
    isSent.value || isUnavailable.value ? null : (props.seats?.free ?? null),
);

const seatsLabel = computed((): string =>
    isUnavailable.value || props.seats === null ? '' : seatsFreeLabel(props.seats.shown, props.seats.capacity, t),
);

const ticketValidation = computed(() =>
    validateWalkInBookingTickets({
        ticketTypeOptions: props.ticketTypeOptions,
        ticketQuantities: ticketQuantities.value,
        freeSeats: freeSeats.value,
        t,
    }),
);

/** Nobody can say that the tickets fit, so their total means nothing. Unlike a trip without a known capacity, where everyone fits. */
const areSeatsUnknown = computed(() => !isSent.value && (isUnavailable.value || props.seats === null));

const total = computed((): string =>
    areSeatsUnknown.value ||
    hasTooManyTickets({
        ticketTypeOptions: props.ticketTypeOptions,
        ticketQuantities: ticketQuantities.value,
        freeSeats: freeSeats.value,
    })
        ? '—'
        : formatTicketTotal(props.ticketTypeOptions, countedQuantities.value, String(locale.value), t),
);

/** Shown at once: another device may take the seats while the form is being filled. */
const isOverCapacity = computed(
    () => freeSeats.value !== null && ticketValidation.value.totalSelected > freeSeats.value,
);

const maximumReasons = computed(() =>
    ticketTypeMaximumReasons({
        ticketTypeOptions: props.ticketTypeOptions,
        ticketQuantities: ticketQuantities.value,
        appliesDependencies: false,
        t,
    }),
);

const contactSchema = computed(() => createWalkInBookingContactFormSchema(t));
const { handleSubmit, defineField, resetForm } = useForm({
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

const { hasChanges: hasTypedChanges, markUnchanged } = useFormBaseline(() => [
    ticketQuantities.value,
    [contactName, contactEmail, contactPhone, country].map(({ value }) => cleanText(String(value ?? ''))),
]);
/** Not in the baseline: a sync that brings a question changes nothing that staff typed. */
const hasChanges = computed(
    () => hasTypedChanges.value || customAnswers.value.some((answer) => cleanText(answer) !== ''),
);

type ContactDetails = { email: string; phone: string; country: string };

const NO_DETAILS: ContactDetails = { email: '', phone: '', country: DEFAULT_COUNTRY_CODE };
/** What the chosen guest filled. */
let filledDetails = NO_DETAILS;

/** Also empties what this guest did not give: it may be left from another one. */
function fillContact(guest: GuestSuggestion): void {
    filledDetails = {
        email: guest.email ?? NO_DETAILS.email,
        phone: guest.phone ?? NO_DETAILS.phone,
        country: guest.country ?? NO_DETAILS.country,
    };
    contactName.value = guest.name;
    contactEmail.value = filledDetails.email;
    contactPhone.value = filledDetails.phone;
    country.value = filledDetails.country;
}

/** A name typed again from its first letter is someone else: the details of the chosen guest go, unless staff changed them. */
function onNameTyped(name: string): void {
    if (name.trim().length > 1) {
        return;
    }
    for (const [field, key] of [[contactEmail, 'email'], [contactPhone, 'phone'], [country, 'country']] as const) {
        if (field.value === filledDetails[key]) {
            field.value = NO_DETAILS[key];
        }
    }
    filledDetails = NO_DETAILS;
}

function resetDialogState(): void {
    wasSubmitted.value = false;
    filledDetails = NO_DETAILS;
    isSent.value = false;
    ticketQuantities.value = {
        ...Object.fromEntries(props.ticketTypeOptions.map(({ id }) => [id, 0])),
        ...defaultTicketQuantities(
            offeredTicketTypes(props.ticketTypeOptions, props.ticketConstraints),
            freeSeats.value,
        ),
    };
    answersByQuestion.value = {};
    resetForm({
        values: {
            contact_name: '',
            contact_email: '',
            contact_phone: '',
            country: DEFAULT_COUNTRY_CODE,
        },
    });
    markUnchanged();
}

watch(
    () => props.open,
    (isOpen) => {
        if (isOpen) {
            resetDialogState();
        }
    },
);

async function sendSale(values: GenericObject, boards: boolean): Promise<void> {
    if (isSent.value || isUnavailable.value) {
        return;
    }

    const { customFieldMap } = answerValidation.value;
    if (!ticketValidation.value.canContinue || customFieldMap === null) {
        return;
    }

    let isSaved = false;
    isSent.value = true;
    isSaving.value = true;
    try {
        isSaved = await props.onConfirm({
            ticketQuantities: Object.fromEntries(
                props.ticketTypeOptions.map(({ id }) => [id, countedQuantities.value[id] ?? 0]),
            ),
            contactName: String(values.contact_name).trim(),
            contactEmail: values.contact_email,
            contactPhone: values.contact_phone,
            country: String(values.country).trim().toUpperCase(),
            customFieldMap,
            boards,
        });
    } finally {
        isSaving.value = false;
        isSent.value = isSaved;
    }
    if (isSaved) {
        emit('update:open', false);
    }
}

/** Shows the errors of the tickets, the contact and the questions together. */
async function onSubmit(boards: boolean, event?: Event): Promise<void> {
    wasSubmitted.value = true;
    await handleSubmit((values) => sendSale(values, boards))(event);
}
</script>
