<template>
    <AppEntityCreatePageLayout
        :title="t('programsControlAdmin.createBookingTitle')"
        :back-to="backTo"
        :back-label="t('programsControlAdmin.backToBookings')"
    >
        <AppCardSection :label="t('programsControlAdmin.bookingDetails')">
            <AppForm :has-changes="hasChanges" @submit="onSubmit" @refused="wasSubmitted = true">
                <div class="column gap-4">
                    <AppSingleSelect
                        v-model="tripId"
                        v-bind="tripIdProps"
                        :options="tripOptions"
                        :missing-label="t('programsControl.tripNotAvailable')"
                        allows-missing
                        :label="t('programsControlAdmin.trip')"
                        :disable="isSubmitting"
                        :error="tripIdProps.error || shownTripBlockedReason !== ''"
                        :error-message="shownTripBlockedReason || tripIdProps.errorMessage"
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
                    <AppSingleSelect
                        v-model="ticketTypeId"
                        v-bind="ticketTypeIdProps"
                        :options="ticketTypeOptions"
                        :missing-label="t('programsControl.ticketTypeNotFound')"
                        :label="t('programsControl.ticketType')"
                        :disable="isSubmitting"
                    />
                    <div>
                        <AppTicketConstraintNotice
                            :constraints="ticketConstraints"
                            :quantities="ticketTypeId === '' ? {} : { [ticketTypeId]: 1 }"
                            :ticket-type-titles-by-id="ticketTypeTitlesById"
                        />
                        <AppSubmitButton
                            :label="t('programsControlAdmin.createBooking')"
                        />
                    </div>
                </div>
            </AppForm>
        </AppCardSection>
    </AppEntityCreatePageLayout>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import {
    createBookingAdminFormSchema,
    type BookingAdminFormValues,
} from '../models/bookings/bookings.validation';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
import { useBookingCustomAnswers } from '../composables/useBookingCustomAnswers';
import { DEFAULT_COUNTRY_CODE } from '../composables/useCountryOptions';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows, rowsSoFar } from '../powersync/live-query-casts';
import { writeTogether } from '../powersync/local-writes';
import { useBookingAdminCrud } from '../composables/useBookingAdminCrud';
import { useProgram } from '../composables/useProgram';
import { useProgramTicketTypes } from '../composables/useProgramTicketTypes';
import { useProgramTripSelectOptions } from '../composables/useProgramTripSelectOptions';
import { useTripSeats } from '../composables/useTripSeats';
import { useChangeAnnouncement } from '../composables/useChangeAnnouncement';
import { useFormBaseline } from '../composables/useFormBaseline';
import { cleanText } from '../utilities/clean-text';
import { controlContextNamedRoute } from '../utilities/control-context-route';
import { parseProgramBookingQuestions } from '../utilities/program-booking-questions';
import { parseTripTicketConstraints } from '../utilities/trip-ticket-constraints';
import { UserFacingError } from '../utilities/user-facing-error';
import AppEntityCreatePageLayout from '../layouts/AppEntityCreatePageLayout.vue';
import AppCardSection from '../components/ui/AppCardSection.vue';
import AppForm from '../components/ui/AppForm.vue';
import AppSubmitButton from '../components/ui/AppSubmitButton.vue';
import AppCountrySelect from '../components/molecules/AppCountrySelect.vue';
import AppSingleSelect from '../components/molecules/AppSingleSelect.vue';
import AppTicketConstraintNotice from '../components/molecules/AppTicketConstraintNotice.vue';
import AppBookingCustomQuestionsFields from '../components/molecules/AppBookingCustomQuestionsFields.vue';

const powersync = getAppPowerSyncContext();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { createWalkInBooking } = useBookingAdminCrud();
const { saveAndAnnounce } = useChangeAnnouncement();

const wasSubmitted = ref(false);

const programId = computed(() => String(route.params.programId ?? '').trim());

const backTo = computed(() => controlContextNamedRoute(route, 'control.bookings.list'));

const schema = computed(() => createBookingAdminFormSchema(t));
const { handleSubmit, defineField, isSubmitting, resetForm, values: typed } = useForm<BookingAdminFormValues>({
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

const { tripBlock, takeSeats, tripSelectLabel } = useTripSeats(powersync.activeProgramIdRef, tripRows);

/** A full trip stays in the list: staff who look for it see why it is not possible. */
const tripOptions = computed(() =>
    tripRows.value && tripRows.value.map((trip) => ({ value: String(trip.id), label: tripSelectLabel(trip, programTimezone.value) })),
);

const selectedTrip = computed(() => tripRows.value?.find((trip) => String(trip.id) === tripId.value) ?? null);

const tripBlockedReason = computed((): string => {
    const block = tripBlock(tripRows.value, tripId.value, 1);
    return block === null ? '' : t(block);
});

/** Not while the form is sent: the new booking may take the last seat. */
const shownTripBlockedReason = computed(() => (isSubmitting.value ? '' : tripBlockedReason.value));

const ticketConstraints = computed(() => parseTripTicketConstraints(selectedTrip.value?.ticket_setup));

const program = useProgram(powersync.activeProgramIdRef);
const bookingQuestions = computed(() => parseProgramBookingQuestions(program.value?.booking_questions));

const { answersByQuestion, customAnswers, answerValidation } = useBookingCustomAnswers(bookingQuestions);

const { hasChanges: hasTypedFields } = useFormBaseline(() => typed);
/** Not in the baseline: a sync that brings a question changes nothing that staff typed. */
const hasChanges = computed(() => hasTypedFields.value || customAnswers.value.some((answer) => cleanText(answer) !== ''));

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
async function onSubmit(event?: Event): Promise<void> {
    wasSubmitted.value = true;
    await submit(event);
}

const submit = handleSubmit(async (values) => {
    const { customFieldMap } = answerValidation.value;
    if (customFieldMap !== null && tripBlockedReason.value === '') {
        await createBooking(values, customFieldMap);
    }
});

async function createBooking(
    values: BookingAdminFormValues,
    customFieldMap: Record<string, string>,
): Promise<void> {
    const booking = await saveAndAnnounce(
        () =>
            takeSeats(
                () => {
                    if (tripBlockedReason.value !== '') {
                        throw new UserFacingError(tripBlockedReason.value);
                    }
                    return { tripId: values.tripId, count: 1 };
                },
                () =>
                    writeTogether((write) =>
                        createWalkInBooking(write, {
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
            ),
        {
            kind: 'saved',
            done: t('programsControlAdmin.bookingCreated'),
            errorGeneric: t('programsControl.errorGeneric'),
        },
    );
    if (booking === undefined) {
        return;
    }

    // The booking exists: sending the same form again would create a second one.
    resetForm();
    answersByQuestion.value = {};
    wasSubmitted.value = false;
    try {
        await router.push(
            controlContextNamedRoute(route, 'control.bookings.edit', { bookingId: booking.bookingId }),
        );
    } catch (error) {
        console.error('The sheet of the new booking did not open:', error);
    }
}
</script>
