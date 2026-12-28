<template>
    <q-card tag="article" flat bordered class="bg-white" data-testid="booking-on-hold">
        <q-card-section class="column gap-2">
            <q-badge class="self-start" color="warning" text-color="dark" :label="t('publicCustomerBookings.onHold')" />
            <AppAlertBanner variant="warning" class="mb-0!">
                {{ t('publicCustomerBookings.holdBody', { time: deadline }) }}
            </AppAlertBanner>
            <PublicBookingSummary is-compact :booking="booking.summary" :total="booking.total" />
            <p v-if="booking.contactName" class="text-body2 mb-0! wrap-anywhere">
                {{ t('publicCustomerBookings.bookedAs', { name: booking.contactName }) }}
            </p>
            <q-btn color="positive" no-caps icon="check" data-testid="confirm" :loading="isConfirming"
                :disable="isSaving && !isConfirming" :label="t('publicCustomerBookings.confirmHold')"
                @click="emit('confirm')" />
            <q-btn v-if="booking.blockReason === null" flat no-caps color="negative" icon="event_busy"
                data-testid="cancel" :disable="isSaving" :label="t('publicCustomerBookings.cancel')"
                @click="emit('cancel')" />
        </q-card-section>
    </q-card>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CustomerBooking } from '../../composables/useCustomerBookings';
import { formatIsoInTimezone, toIntlLocale } from '../../utilities/program-timezone-datetime';
import PublicBookingSummary from '../molecules/PublicBookingSummary.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

/** A booking that the customer has not confirmed yet. Someone else may have typed their address. */
const props = defineProps<{
    booking: CustomerBooking;
    isConfirming: boolean;
    /** Another change is running, on this booking or not. */
    isSaving: boolean;
}>();

const emit = defineEmits<{ confirm: []; cancel: [] }>();

const { t, locale } = useI18n();

const deadline = computed(() =>
    formatIsoInTimezone(
        props.booking.confirmationExpiresAt ?? '',
        props.booking.summary.timezone,
        toIntlLocale(String(locale.value)),
        { timeStyle: 'short' },
    ),
);
</script>
