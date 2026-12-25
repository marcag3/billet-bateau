<template>
    <AppFormDialog v-model="openModel" aria-labelledby="walk-in-title" aria-describedby="walk-in-trip"
        :has-changes="hasChanges" :is-saving="false">
        <!-- The padding keeps the focused field above the total. -->
        <q-card class="full-width scroll-pb-14" style="max-width: 520px">
            <q-card-section class="pb-0">
                <h2 id="walk-in-title" class="text-h6 m-0">{{ t('programsControl.addWalkIn') }}</h2>
                <div id="walk-in-trip" class="text-body1">
                    <template v-if="departure !== ''">
                        {{ t('programsControl.walkInTrip', { departure }) }}
                    </template>
                    <span role="status">
                        <template v-if="seatsLabel !== ''"> · {{ seatsLabel }}</template>
                    </span>
                    <div v-if="otherDayNotice !== ''" class="text-weight-medium">{{ otherDayNotice }}</div>
                </div>
            </q-card-section>

            <q-form ref="formRef" @submit="(event) => onSubmit(boardsByDefault, event)">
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
                        :quantities="ticketQuantities"
                        :ticket-type-titles-by-id="ticketTypeTitlesById"
                    />

                    <q-input
                        v-model="contactName"
                        v-bind="{ ...contactNameProps, autocapitalize: 'words' }"
                        outlined
                        autocomplete="off"
                        :label="t('publicBooking.contactName')"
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
                    <q-btn v-for="{ boards, isMain } in actions" :key="String(boards)" color="primary" no-caps
                        class="min-h-11!" :outline="!isMain" :type="isMain ? 'submit' : 'button'"
                        :label="boards ? t('programsControl.saveAndCheckIn') : t('common.save')"
                        :disable="isUnavailable" @click="isMain || onSubmit(boards)" />
                </q-card-actions>
            </q-form>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import type { QForm } from 'quasar';
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useForm, type GenericObject } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import { createWalkInBookingContactFormSchema } from '../../models/public-booking/public-booking.validation';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import { useBookingCustomAnswers } from '../../composables/useBookingCustomAnswers';
import { DEFAULT_COUNTRY_CODE } from '../../composables/useCountryOptions';
import { useFormBaseline } from '../../composables/useFormBaseline';
import {
    defaultTicketQuantities,
    ticketTypeMaximumReasons,
    validateWalkInBookingTickets,
} from '../../utilities/public-booking-validation';
import { offeredTicketTypes, type StaffTripTicketConstraints } from '../../utilities/trip-ticket-constraints';
import { freeSeatCount, seatsFreeLabel } from '../../utilities/seat-labels';
import { formatTicketTotal } from '../../utilities/ticket-type-display';
import AppCountrySelect from '../molecules/AppCountrySelect.vue';
import AppBookingCustomQuestionsFields from '../molecules/AppBookingCustomQuestionsFields.vue';
import AppFormDialog from '../molecules/AppFormDialog.vue';
import AppTicketConstraintNotice from '../molecules/AppTicketConstraintNotice.vue';
import AppTicketQuantityPicker from '../molecules/AppTicketQuantityPicker.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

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
    bookedCount: number;
    tripCapacity: number | null;
    /** What the trip accepts online: staff are only warned. */
    ticketConstraints: StaffTripTicketConstraints | null;
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
    confirm: [payload: WalkInBookingConfirmPayload];
}>();

const { t, locale } = useI18n();

const openModel = computed({
    get: () => props.open,
    set: (value: boolean) => emit('update:open', value),
});

const ticketQuantities = ref<Record<string, number>>({});
const { hasChanges: hasChangedTickets, markUnchanged: markTicketsUnchanged } = useFormBaseline(
    () => ticketQuantities.value,
);
const { customAnswers, answerValidation, hasChangedAnswers, resetCustomAnswers } = useBookingCustomAnswers(
    () => props.bookingQuestions,
);
const ticketTypeTitlesById = computed(() =>
    Object.fromEntries(props.ticketTypeOptions.map(({ id, title }) => [id, title])),
);
const total = computed((): string =>
    formatTicketTotal(props.ticketTypeOptions, ticketQuantities.value, String(locale.value), t),
);

/** The guest of a trip of today is at the dock. */
const boardsByDefault = computed(() => props.otherDayNotice === '');
const actions = computed(() => [
    { boards: !boardsByDefault.value, isMain: false },
    { boards: boardsByDefault.value, isMain: true },
]);

const formRef = useTemplateRef<QForm>('formRef');

const wasSubmitted = ref(false);
/** Once sent, the dialog closes: a second tap sends nothing, and the new booking is not counted against itself. */
const isSent = ref(false);

const isUnavailable = computed(() => props.unavailableReason !== '' && !isSent.value);

const freeSeats = computed((): number | null =>
    isSent.value || isUnavailable.value ? null : freeSeatCount(props.bookedCount, props.tripCapacity),
);

const seatsLabel = computed((): string =>
    isUnavailable.value ? '' : seatsFreeLabel(props.bookedCount, props.tripCapacity, t),
);

const ticketValidation = computed(() =>
    validateWalkInBookingTickets({
        ticketTypeOptions: props.ticketTypeOptions,
        ticketQuantities: ticketQuantities.value,
        freeSeats: freeSeats.value,
        t,
    }),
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

const contactSchema = createWalkInBookingContactFormSchema(t);
const { handleSubmit, defineField, meta, resetForm } = useForm({
    validationSchema: contactSchema,
    initialValues: {
        contact_name: '',
        contact_email: '',
        contact_phone: '',
        country: DEFAULT_COUNTRY_CODE,
    },
});

const hasChanges = computed(() => meta.value.dirty || hasChangedTickets.value || hasChangedAnswers.value);

const quasarField = createQuasarFieldBinder(defineField);
const [contactName, contactNameProps] = quasarField('contact_name');
const [contactEmail, contactEmailProps] = quasarField('contact_email');
const [contactPhone, contactPhoneProps] = quasarField('contact_phone');
const [country, countryProps] = quasarField('country');

function resetDialogState(): void {
    wasSubmitted.value = false;
    isSent.value = false;
    ticketQuantities.value = {
        ...Object.fromEntries(props.ticketTypeOptions.map(({ id }) => [id, 0])),
        ...defaultTicketQuantities(
            offeredTicketTypes(props.ticketTypeOptions, props.ticketConstraints),
            freeSeats.value,
        ),
    };
    markTicketsUnchanged();
    resetCustomAnswers();
    resetForm({
        values: {
            contact_name: '',
            contact_email: '',
            contact_phone: '',
            country: DEFAULT_COUNTRY_CODE,
        },
    });
}

watch(
    () => props.open,
    (isOpen) => {
        if (isOpen) {
            resetDialogState();
        }
    },
);

function focusFirstError(): Promise<void> {
    return focusFirstInvalidField(formRef.value);
}

function sendSale(values: GenericObject, boards: boolean): void {
    if (isSent.value || isUnavailable.value) {
        return;
    }

    const { customFieldMap } = answerValidation.value;
    if (!ticketValidation.value.canContinue || customFieldMap === null) {
        void focusFirstError();
        return;
    }

    isSent.value = true;
    emit('confirm', {
        ticketQuantities: Object.fromEntries(
            props.ticketTypeOptions.map(({ id }) => [id, ticketQuantities.value[id] ?? 0]),
        ),
        contactName: String(values.contact_name).trim(),
        contactEmail: values.contact_email,
        contactPhone: values.contact_phone,
        country: String(values.country).trim().toUpperCase(),
        customFieldMap,
        boards,
    });
    emit('update:open', false);
}

/** Shows the errors of the tickets, the contact and the questions together. */
function onSubmit(boards: boolean, event?: Event | SubmitEvent): void {
    wasSubmitted.value = true;
    void handleSubmit((values) => sendSale(values, boards), focusFirstError)(event);
}
</script>
