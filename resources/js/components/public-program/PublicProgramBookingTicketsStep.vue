<template>
    <q-form ref="formRef" v-bind="{ novalidate: true }" class="p-4" @submit="onSubmit">
        <q-card v-if="hasProductSummary" flat bordered class="mb-4">
            <q-img v-if="productBannerUrl != null" :src="productBannerUrl" :alt="productName ?? ''" height="180px"
                fit="cover" />
            <q-card-section v-if="productName != null || productDescription != null">
                <div v-if="productName != null" class="text-subtitle1 text-weight-medium">{{ productName }}</div>
                <p v-if="productDescription != null" class="text-body2 text-grey-9 mb-0!">
                    {{ productDescription }}
                </p>
            </q-card-section>
        </q-card>

        <p v-if="limitsHint" data-testid="booking-limits" class="text-body2 md:px-6">{{ limitsHint }}</p>
        <p v-if="ticketTypeOptions.length === 0" class="text-body1 text-grey-9">
            {{ t('publicBooking.noTicketTypesForTrip') }}
        </p>
        <AppTicketQuantityPicker
            v-else
            v-model:ticket-quantities="ticketQuantities"
            :ticket-type-options="ticketTypeOptions"
            :format-ticket-type-price="formatTicketTypePrice"
            :ticket-errors="ticketErrors"
            :show-errors="showErrors || wasSubmitted"
            :maximum-reasons="maximumReasons"
            :free-seats="selectedTrip?.remaining_capacity"
            :max-per-booking="selectedTrip?.ticket_constraints?.max_per_booking"
        />
        <div class="mt-4 md:px-6">
            <slot name="summary" />
        </div>
        <div class="row gap-2 mt-4 justify-between">
            <q-btn flat no-caps color="primary" :label="t('publicBooking.back')" @click="emit('back')" />
            <q-btn v-if="ticketTypeOptions.length > 0" color="primary" no-caps type="submit"
                :label="t('publicBooking.continue')" />
        </div>
    </q-form>
</template>

<script setup lang="ts">
import type { QForm } from 'quasar';
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BookingTicketTypeOption, BookingTripOption } from '../../models/public-booking/public-booking.types';
import { pickTripBannerUrl } from '../../utilities/public-booking-trip-display';
import { ticketTypeMaximumReasons, type TicketQuantityEntry } from '../../utilities/public-booking-validation';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import AppTicketQuantityPicker from '../molecules/AppTicketQuantityPicker.vue';

const props = withDefaults(
    defineProps<{
        /** Those that the selected trip offers. */
        ticketTypeOptions: BookingTicketTypeOption[];
        formatTicketTypePrice: (tt: BookingTicketTypeOption) => string;
        canContinue: boolean;
        ticketErrors?: Record<string, string>;
        /** Without waiting for a change: for tickets chosen earlier. */
        showErrors?: boolean;
        selectedTrip?: BookingTripOption;
    }>(),
    {
        ticketErrors: () => ({}),
        showErrors: false,
        selectedTrip: undefined,
    },
);

const productName = computed((): string | null => {
    const name = String(props.selectedTrip?.product_name ?? '').trim();
    return name.length > 0 ? name : null;
});

const productDescription = computed((): string | null => {
    const description = String(props.selectedTrip?.product_description ?? '').trim();
    return description.length > 0 ? description : null;
});

const productBannerUrl = computed((): string | null => {
    if (props.selectedTrip == null) {
        return null;
    }

    return pickTripBannerUrl(props.selectedTrip);
});

const hasProductSummary = computed(
    () => productName.value != null || productDescription.value != null || productBannerUrl.value != null,
);

const emit = defineEmits<{
    back: [];
    continue: [];
}>();

const ticketQuantities = defineModel<Record<string, TicketQuantityEntry>>('ticketQuantities', { required: true });

const { t } = useI18n();

const formRef = useTemplateRef<QForm>('formRef');
const wasSubmitted = ref(false);

function onSubmit(): void {
    if (props.canContinue) {
        emit('continue');
        return;
    }
    wasSubmitted.value = true;
    void focusFirstInvalidField(formRef.value);
}

/** What the trip accepts in one booking, empty without a limit. */
const limitsHint = computed((): string => {
    const constraints = props.selectedTrip?.ticket_constraints;
    if (constraints == null || props.ticketTypeOptions.length === 0) {
        return '';
    }
    const { min_per_booking: min, max_per_booking: max } = constraints;

    return [
        ...(min > 1 ? [t('publicBooking.minPerBooking', { min: String(min) })] : []),
        ...(max !== null ? [t('publicBooking.maxPerBooking', { max: String(max) })] : []),
    ].join(' ');
});

const maximumReasons = computed(() =>
    ticketTypeMaximumReasons({
        ticketTypeOptions: props.ticketTypeOptions,
        ticketQuantities: ticketQuantities.value,
        appliesDependencies: true,
        t,
    }),
);
</script>
