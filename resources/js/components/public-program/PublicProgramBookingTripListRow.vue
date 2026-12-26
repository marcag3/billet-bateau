<template>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- The button in the row brings the keyboard and the screen reader: its click bubbles up to here. -->
    <tr class="cursor-pointer" @click="emit('select')">
        <td class="text-center align-top w-10 sm:w-14">
            <q-avatar v-if="bannerUrl != null" rounded class="!size-9 sm:!size-12">
                <q-img :src="bannerUrl" :alt="trip.product_name" fit="cover" />
            </q-avatar>
        </td>
        <td class="align-top whitespace-nowrap !whitespace-nowrap" style="width: 1%">
            <div v-if="showDepartureDate">{{ departureDateLabel }}</div>
            <div :class="showDepartureDate ? 'text-body2 text-grey-9' : undefined">
                {{ departureTimeLabel }}
            </div>
        </td>
        <td class="align-top min-w-0 !whitespace-normal break-words">
            <button type="button" :aria-current="isSelected ? 'true' : undefined"
                class="relative block w-full min-h-11 text-left cursor-pointer rounded-sm">
                <span class="sr-only">{{ departureDateLabel }}, {{ departureTimeLabel }}, </span>
                <span class="text-weight-medium">{{ trip.product_name }}</span>
                <q-icon v-if="isSelected" name="check_circle" color="primary" size="xs" class="ml-1" />
                <span v-if="waterRouteLine != null" class="block text-body2 text-grey-9">
                    <span class="sr-only">, </span>{{ waterRouteLine }}
                </span>
                <span class="sr-only">, {{ availabilityLabel }}</span>
            </button>
        </td>
        <td class="align-top whitespace-nowrap !whitespace-nowrap" style="width: 1%">{{ availabilityLabel }}</td>
    </tr>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BookingTripOption } from '../../models/public-booking/public-booking.types';
import {
    formatWaterRouteDurationLabel,
    formatWaterRouteLine,
    pickTripBannerUrl,
} from '../../utilities/public-booking-trip-display';

const props = defineProps<{
    trip: BookingTripOption;
    departureDateLabel: string;
    /** False under a day heading that already shows the date. */
    showDepartureDate: boolean;
    departureTimeLabel: string;
    availabilityLabel: string;
    isSelected: boolean;
}>();

const emit = defineEmits<{
    select: [];
}>();

const { t } = useI18n();

const bannerUrl = computed(() => pickTripBannerUrl(props.trip));

const waterRouteLine = computed(() =>
    formatWaterRouteLine(props.trip, (minutes) => formatWaterRouteDurationLabel(minutes, t)),
);
</script>

<style scoped>
/* Same outline as in AppControlPanelTripCard.vue. */
button:focus-visible {
    outline: 2px solid var(--q-primary);
    outline-offset: 2px;
}
</style>
