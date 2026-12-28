<template>
    <AppFormDialog v-model="isOpen" aria-labelledby="reduce-seats-title" :has-changes="hasChanges" :is-saving="isSaving">
        <q-card class="full-width" style="max-width: 480px">
            <q-card-section class="pb-0!">
                <h2 id="reduce-seats-title" class="text-h6 m-0">{{ t('publicCustomerBookings.reduceSeats') }}</h2>
            </q-card-section>
            <q-card-section class="column no-wrap gap-4">
                <p class="mb-0!">{{ t('publicCustomerBookings.reduceHint') }}</p>
                <AppTicketQuantityPicker ref="pickerRef" v-model:ticket-quantities="entries"
                    :ticket-type-options="booking.ticketTypes" :max-quantities="booking.ticketQuantities"
                    :format-ticket-type-price="formatPrice" />
                <AppAlertBanner v-if="validationMessage" variant="error" class="mb-0">{{ validationMessage }}</AppAlertBanner>
            </q-card-section>
            <q-card-actions align="right">
                <q-btn v-close-popup flat no-caps :label="t('publicCustomerBookings.close')" :disable="isSaving" />
                <q-btn color="primary" no-caps data-testid="confirm-reduce"
                    :label="t('publicCustomerBookings.confirmReduce')" :loading="isSaving"
                    :disable="!hasEntryErrors && (!isReduced || validationMessage !== '')" @click="confirm" />
            </q-card-actions>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CustomerBooking } from '../../composables/useCustomerBookings';
import { useFormBaseline } from '../../composables/useFormBaseline';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import {
    countedTicketQuantities,
    ticketEntryErrors,
    validatePublicBookingTickets,
    type TicketQuantityEntry,
} from '../../utilities/public-booking-validation';
import { formatBookingTotal } from '../../utilities/ticket-type-display';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import AppFormDialog from '../molecules/AppFormDialog.vue';
import AppTicketQuantityPicker from '../molecules/AppTicketQuantityPicker.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

const props = defineProps<{ booking: CustomerBooking; isSaving: boolean }>();

const emit = defineEmits<{ confirm: [quantitiesToKeep: Record<string, number>] }>();

const isOpen = defineModel<boolean>({ required: true });

const { t, locale } = useI18n();

const pickerRef = useTemplateRef('pickerRef');

const entries = ref<Record<string, TicketQuantityEntry>>({ ...props.booking.ticketQuantities });
const quantities = computed(() => countedTicketQuantities(entries.value));
const { hasChanges } = useFormBaseline(() => entries.value);

/** What the customer booked at: the type may have another price today. */
function formatPrice({ id }: BookingTicketTypeOption): string {
    const price = props.booking.ticketPrices[id];
    return price === undefined ? '' : formatBookingTotal(price, String(locale.value), t);
}

/** The picker shows them. */
const hasEntryErrors = computed(
    () =>
        Object.keys(
            ticketEntryErrors({
                ticketTypeOptions: props.booking.ticketTypes,
                ticketQuantities: entries.value,
                maxQuantities: props.booking.ticketQuantities,
                t,
            }),
        ).length > 0,
);

const isReduced = computed(() =>
    Object.entries(props.booking.ticketQuantities).some(([typeId, current]) => quantities.value[typeId] < current),
);

const validationMessage = computed((): string => {
    if (hasEntryErrors.value || !isReduced.value) {
        return '';
    }
    const total = Object.values(quantities.value).reduce((sum, quantity) => sum + quantity, 0);
    if (total === 0) {
        return t('publicCustomerBookings.keepOneSeat');
    }
    if (total < props.booking.minTickets) {
        return t('publicCustomerBookings.keepMinimum', { min: String(props.booking.minTickets) });
    }

    // Staff may have booked outside the limits: only what the customer changes has to respect them.
    const ticketTypeOptions = props.booking.ticketTypes.map((type) => ({
        ...type,
        max_per_purchase: null,
        min_per_purchase:
            quantities.value[type.id] === props.booking.ticketQuantities[type.id] ? 0 : type.min_per_purchase,
    }));
    const { errors } = validatePublicBookingTickets({
        ticketTypeOptions,
        ticketQuantities: quantities.value,
        selectedTrip: { remaining_capacity: Infinity },
        t,
    });

    return Object.values(errors)[0] ?? '';
});

function confirm(): void {
    if (hasEntryErrors.value) {
        void focusFirstInvalidField(pickerRef.value);
        return;
    }
    emit('confirm', quantities.value);
}
</script>
