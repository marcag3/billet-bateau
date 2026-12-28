<template>
    <q-card tag="article" flat bordered class="bg-white" data-testid="upcoming-booking">
        <PublicBookingSummary :booking="booking.summary" :total="booking.total" />

        <q-card-section v-if="blockMessage !== null" class="pt-2!">
            <AppAlertBanner variant="info" class="mb-0">{{ blockMessage }}</AppAlertBanner>
        </q-card-section>
        <template v-else>
            <q-card-section class="pt-2! pb-0!">
                <AppArrivalNotice :departure-at="booking.summary.departureAt" :timezone="booking.summary.timezone" />
            </q-card-section>
            <q-card-section class="column gap-2">
                <q-btn data-focus-anchor outline no-caps color="primary" icon="event_repeat" data-testid="change-trip"
                    :label="t('publicCustomerBookings.changeTrip')" @click="emit('changeTrip')" />
                <q-btn v-if="seats > 1" outline no-caps color="primary" icon="group_remove" data-testid="reduce"
                    :label="t('publicCustomerBookings.reduceSeats')" @click="emit('reduce')" />
                <q-btn flat no-caps color="negative" icon="event_busy" data-testid="cancel"
                    :label="t('publicCustomerBookings.cancel')" @click="emit('cancel')" />
            </q-card-section>
        </template>
    </q-card>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CustomerBooking } from '../../composables/useCustomerBookings';
import AppArrivalNotice from '../molecules/AppArrivalNotice.vue';
import PublicBookingSummary from '../molecules/PublicBookingSummary.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

const props = defineProps<{ booking: CustomerBooking }>();

const emit = defineEmits<{ changeTrip: []; reduce: []; cancel: [] }>();

const { t } = useI18n();

const seats = computed(() =>
    Object.values(props.booking.ticketQuantities).reduce((total, quantity) => total + quantity, 0),
);

const blockMessage = computed((): string | null => {
    switch (props.booking.blockReason) {
        case null:
            return null;
        case 'checked_in':
            return t('publicCustomerBookings.blockedCheckedIn');
        case 'seat_released':
            return t('publicCustomerBookings.blockedReleased');
        default:
            return t('publicCustomerBookings.blockedStarted');
    }
});
</script>
