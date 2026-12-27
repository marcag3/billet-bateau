<template>
    <!-- The product and the date only filter the list: the chosen trip is what can be lost. -->
    <AppFormDialog v-model="isOpen" :maximized="$q.screen.lt.sm" aria-labelledby="change-trip-title"
        :has-changes="selectedTrip !== null" :is-saving="isSaving">
        <q-card class="full-width" style="max-width: 600px">
            <q-card-section class="row items-center no-wrap pb-0!">
                <h2 id="change-trip-title" ref="titleRef" tabindex="-1" class="text-h6 m-0 outline-none!">{{ t('publicCustomerBookings.changeTrip') }}</h2>
                <q-space />
                <q-btn v-close-popup flat round dense icon="close" :aria-label="t('publicCustomerBookings.close')"
                    :disable="isSaving" />
            </q-card-section>

            <q-card-section v-if="errorMessage" class="pb-0!">
                <AppAlertBanner variant="error" class="mb-0">{{ errorMessage }}</AppAlertBanner>
            </q-card-section>

            <q-card-section v-if="trips === null" class="row justify-center p-8!">
                <q-spinner v-if="!errorMessage" color="primary" size="48px" />
            </q-card-section>

            <q-card-section v-else-if="trips.length === 0">
                {{ t('publicCustomerBookings.noOtherTrip') }}
            </q-card-section>

            <template v-else-if="selectedTrip === null">
                <q-card-section>{{ t('publicCustomerBookings.changeTripHint') }}</q-card-section>
                <PublicProgramBookingTripStep v-model:selected-product-id="selectedProductId"
                    v-model:selected-date-ymd="selectedDateYmd" :trip-options="trips"
                    :program-timezone="booking.summary.timezone" @continue="onSelect" />
            </template>

            <template v-else>
                <q-list separator>
                    <q-item>
                        <q-item-section>
                            <q-item-label caption>{{ t('publicCustomerBookings.currentDeparture') }}</q-item-label>
                            <q-item-label>{{ booking.summary.productName }}</q-item-label>
                            <q-item-label class="whitespace-pre-line">{{ departureLabel(booking.summary.departureAt) }}</q-item-label>
                        </q-item-section>
                    </q-item>
                    <q-item>
                        <q-item-section>
                            <q-item-label caption>{{ t('publicCustomerBookings.newDeparture') }}</q-item-label>
                            <q-item-label class="text-weight-medium">{{ selectedTrip.product_name }}</q-item-label>
                            <q-item-label class="text-weight-medium whitespace-pre-line">{{ departureLabel(selectedTrip.scheduled_departure_at) }}</q-item-label>
                        </q-item-section>
                    </q-item>
                </q-list>
                <q-card-actions vertical class="gap-2">
                    <q-btn color="primary" no-caps data-testid="confirm-trip"
                        :label="t('publicCustomerBookings.confirmChange')" :loading="isSaving"
                        @click="emit('confirm', selectedTrip.id)" />
                    <q-btn flat no-caps color="primary" :label="t('publicCustomerBookings.chooseAnother')"
                        :disable="isSaving" @click="selectedTripId = ''" />
                </q-card-actions>
            </template>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useQuasar } from 'quasar';
import { useI18n } from 'vue-i18n';
import type { CustomerBooking } from '../../composables/useCustomerBookings';
import type { BookingTripOption } from '../../models/public-booking/public-booking.types';
import { formatDepartureLabel } from '../../utilities/program-timezone-datetime';
import AppFormDialog from '../molecules/AppFormDialog.vue';
import PublicProgramBookingTripStep from '../public-program/PublicProgramBookingTripStep.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

const props = defineProps<{
    booking: CustomerBooking;
    /** Null while they load. */
    trips: BookingTripOption[] | null;
    isSaving: boolean;
    errorMessage: string;
}>();

const emit = defineEmits<{ confirm: [tripId: string] }>();

const isOpen = defineModel<boolean>({ required: true });

const $q = useQuasar();
const { t, locale } = useI18n();

const selectedProductId = ref('');
const selectedDateYmd = ref('');
const selectedTripId = ref('');

/** Null again when the list is reloaded without it, after a refusal. */
const selectedTrip = computed(
    (): BookingTripOption | null => props.trips?.find((trip) => trip.id === selectedTripId.value) ?? null,
);

const titleRef = useTemplateRef<HTMLElement>('titleRef');

// Each step replaces the other, with the button that had the focus.
watch(selectedTrip, async () => {
    const focused = document.activeElement;
    await nextTick();
    if (focused?.isConnected === false) {
        titleRef.value?.focus({ preventScroll: true });
    }
});

function onSelect(tripId: string): void {
    selectedTripId.value = tripId;
}

function departureLabel(departureAt: string): string {
    return formatDepartureLabel(departureAt, props.booking.summary.timezone, String(locale.value));
}
</script>
