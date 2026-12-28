<template>
    <AppEntityCreatePageLayout
        :title="t('programsControlAdmin.createBookingTitle')"
        :back-to="backTo"
        :back-label="t('programsControlAdmin.backToBookings')"
    >
        <AppCardSection :label="t('programsControlAdmin.bookingDetails')">
            <q-form ref="formRef" @submit="onSubmit">
                <div class="column gap-4">
                    <q-select
                        v-model="tripId"
                        v-bind="tripIdProps"
                        outlined
                        emit-value
                        map-options
                        :options="tripOptions ?? []"
                        :loading="tripOptions === null"
                        :label="t('programsControlAdmin.trip')"
                        :disable="isSubmitting"
                        :error="tripIdProps.error || shownTripBlockedReason !== ''"
                        :error-message="shownTripBlockedReason || tripIdProps.errorMessage"
                        :display-value="isTripGone ? '' : undefined"
                    />
                    <q-input
                        v-model="contactName"
                        v-bind="contactNameProps"
                        outlined
                        :label="t('publicBooking.contactName')"
                        :disable="isSubmitting"
                    />
                    <q-input
                        v-model="contactEmail"
                        v-bind="contactEmailProps"
                        outlined
                        type="email"
                        :label="t('publicBooking.contactEmailOptional')"
                        :disable="isSubmitting"
                    />
                    <q-input
                        v-model="contactPhone"
                        v-bind="contactPhoneProps"
                        outlined
                        type="tel"
                        :label="t('publicBooking.contactPhoneOptional')"
                        :disable="isSubmitting"
                    />
                    <AppCountrySelect
                        v-model="country"
                        v-bind="countryProps"
                        :label="t('publicBooking.country')"
                        :disable="isSubmitting"
                    />
                    <AppBookingCustomQuestionsFields
                        v-if="bookingQuestions.length > 0"
                        v-model:answers="customAnswers"
                        :questions="bookingQuestions"
                        :errors="wasSubmitted ? answerValidation.errors : {}"
                        :disabled="isSubmitting"
                    />
                    <q-select
                        v-model="ticketTypeId"
                        v-bind="ticketTypeIdProps"
                        outlined
                        emit-value
                        map-options
                        :options="ticketTypeOptions ?? []"
                        :loading="ticketTypeOptions === null"
                        :label="t('programsControl.ticketType')"
                        :disable="isSubmitting"
                    />
                    <div>
                        <AppTicketConstraintNotice
                            :constraints="ticketConstraints"
                            :quantities="ticketTypeId === '' ? {} : { [ticketTypeId]: 1 }"
                            :ticket-type-titles-by-id="ticketTypeTitlesById"
                        />
                        <q-btn
                            color="primary"
                            type="submit"
                            :label="t('programsControlAdmin.createBooking')"
                            :loading="isSubmitting"
                        />
                    </div>
                </div>
            </q-form>
        </AppCardSection>
    </AppEntityCreatePageLayout>
</template>

<script setup lang="ts">
import type { QForm } from 'quasar';
import { useForm } from 'vee-validate';
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import {
    createBookingAdminFormSchema,
    type BookingAdminFormValues,
} from '../models/bookings/bookings.validation';
import { focusFirstInvalidField } from '../validation/focus-first-invalid-field';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
import { useBookingCustomAnswers } from '../composables/useBookingCustomAnswers';
import { DEFAULT_COUNTRY_CODE } from '../composables/useCountryOptions';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows, rowsSoFar } from '../powersync/live-query-casts';
import { useBookingAdminCrud } from '../composables/useBookingAdminCrud';
import { useProgram } from '../composables/useProgram';
import { useProgramTicketTypes } from '../composables/useProgramTicketTypes';
import { useProgramTripSelectOptions } from '../composables/useProgramTripSelectOptions';
import { useTripSeats } from '../composables/useTripSeats';
import { useNotifyAsyncAction } from '../composables/useNotifyAsyncAction';
import { controlContextNamedRoute } from '../utilities/control-context-route';
import { parseProgramBookingQuestions } from '../utilities/program-booking-questions';
import { parseTripTicketConstraints } from '../utilities/trip-ticket-constraints';
import AppEntityCreatePageLayout from '../layouts/AppEntityCreatePageLayout.vue';
import AppCardSection from '../components/ui/AppCardSection.vue';
import AppCountrySelect from '../components/molecules/AppCountrySelect.vue';
import AppTicketConstraintNotice from '../components/molecules/AppTicketConstraintNotice.vue';
import AppBookingCustomQuestionsFields from '../components/molecules/AppBookingCustomQuestionsFields.vue';

const powersync = getAppPowerSyncContext();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { createWalkInBooking } = useBookingAdminCrud();
const { runWithNotify } = useNotifyAsyncAction();

const formRef = useTemplateRef<QForm>('formRef');
const wasSubmitted = ref(false);

const programId = computed(() => String(route.params.programId ?? '').trim());

const backTo = computed(() => controlContextNamedRoute(route, 'control.bookings.list'));

const schema = createBookingAdminFormSchema(t);
const { handleSubmit, defineField, isSubmitting, resetForm } = useForm<BookingAdminFormValues>({
    validationSchema: schema,
    initialValues: {
        tripId: '',
        contact_name: '',
        contact_email: '',
        contact_phone: '',
        country: DEFAULT_COUNTRY_CODE,
        ticketTypeId: '',
    },
});

const quasarField = createQuasarFieldBinder(defineField);
const [tripId, tripIdProps] = quasarField('tripId');
const [contactName, contactNameProps] = quasarField('contact_name');
const [contactEmail, contactEmailProps] = quasarField('contact_email');
const [contactPhone, contactPhoneProps] = quasarField('contact_phone');
const [country, countryProps] = quasarField('country');
const [ticketTypeId, ticketTypeIdProps] = quasarField('ticketTypeId');

const { tripRows, programTimezone } = useProgramTripSelectOptions({
    onlyScheduledOrBoardingTrips: true,
});

const { hasSeats, takeSeats, tripSelectLabel } = useTripSeats(powersync.activeProgramIdRef);

/** A full trip stays in the list: staff who look for it see why it is not possible. */
const tripOptions = computed(() =>
    tripRows.value && tripRows.value.map((trip) => ({ value: String(trip.id), label: tripSelectLabel(trip, programTimezone.value) })),
);

const selectedTrip = computed(() => tripRows.value?.find((trip) => String(trip.id) === tripId.value) ?? null);

/** It left, or was cancelled, since staff chose it. */
const isTripGone = computed(() => tripId.value !== '' && tripRows.value !== null && selectedTrip.value === null);

const tripBlockedReason = computed((): string => {
    if (isTripGone.value) {
        return t('programsControlAdmin.tripUnavailable');
    }
    return hasSeats(tripId.value, 1) ? '' : t('programsControl.capacityFull');
});

/** Not while the form is sent: the new booking may take the last seat. */
const shownTripBlockedReason = computed(() => (isSubmitting.value ? '' : tripBlockedReason.value));

const ticketConstraints = computed(() => parseTripTicketConstraints(selectedTrip.value?.ticket_setup));

const program = useProgram(powersync.activeProgramIdRef);
const bookingQuestions = computed(() => parseProgramBookingQuestions(program.value?.booking_questions));

const { customAnswers, answerValidation, resetCustomAnswers } = useBookingCustomAnswers(bookingQuestions);

const { data: ticketTypesRaw } = useProgramTicketTypes(powersync.activeProgramIdRef);

const ticketTypeOptions = computed(() =>
    liveQueryRows<{ id: string; title: string | null }>(ticketTypesRaw.value)?.map((tt) => ({
        value: String(tt.id),
        label: String(tt.title ?? '—'),
    })) ?? null,
);

const ticketTypeTitlesById = computed(() =>
    Object.fromEntries(rowsSoFar(ticketTypeOptions.value).map(({ value, label }) => [value, label])),
);

/** Shows the errors of the fields, the trip and the questions together. */
async function onSubmit(event?: Event | SubmitEvent): Promise<void> {
    if (isSubmitting.value) {
        return;
    }

    wasSubmitted.value = true;
    let isRefused = false;
    await handleSubmit(
        async (values) => {
            const { customFieldMap } = answerValidation.value;
            if (customFieldMap === null || tripBlockedReason.value !== '') {
                isRefused = true;
                return;
            }
            await createBooking(values, customFieldMap);
        },
        () => {
            isRefused = true;
        },
    )(event);
    // Only now: the fields are disabled while the form is sent, and could not take the focus.
    if (isRefused) {
        await focusFirstInvalidField(formRef.value);
    }
}

async function createBooking(
    values: BookingAdminFormValues,
    customFieldMap: Record<string, string>,
): Promise<void> {
    const booking = await runWithNotify(
        () =>
            takeSeats(
                () => ({ tripId: values.tripId, count: 1 }),
                () =>
                    createWalkInBooking({
                        programId: programId.value,
                        tripId: values.tripId,
                        ticketQuantities: { [values.ticketTypeId]: 1 },
                        contactName: values.contact_name,
                        contactEmail: values.contact_email,
                        contactPhone: values.contact_phone,
                        country: values.country,
                        customFieldMap,
                    }),
            ),
        {
            successMessage: t('programsControlAdmin.bookingCreated'),
            errorGeneric: t('programsControl.errorGeneric'),
        },
    );
    if (booking === undefined) {
        return;
    }

    try {
        await router.push(
            controlContextNamedRoute(route, 'control.bookings.edit', { bookingId: booking.bookingId }),
        );
    } catch (error) {
        console.error('The sheet of the new booking did not open:', error);
        // The booking exists: sending the same form again would create a second one.
        resetForm();
        resetCustomAnswers();
        wasSubmitted.value = false;
    }
}
</script>
