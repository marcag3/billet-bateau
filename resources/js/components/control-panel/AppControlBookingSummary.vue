<template>
    <section aria-labelledby="booking-summary-name" class="column gap-1">
        <component :is="headingTag" id="booking-summary-name" class="text-h6 m-0 wrap-break-word" tabindex="-1" data-focus-anchor>
            {{ name }}
        </component>
        <div class="row items-center gap-x-2">
            <span class="text-body1 wrap-anywhere">{{ departure }}</span>
            <AppTripStatusChip :voyage-status="voyageStatus" class="m-0" />
        </div>
        <div class="text-body1 text-weight-medium">
            <q-icon :name="display.icon" :color="display.color" size="xs" />
            {{ t(display.labelKey) }}
        </div>
        <div v-if="explanation" class="text-body2">{{ explanation }}</div>
        <div class="text-h6" role="status">{{ attendance }}</div>
        <div v-for="reason in blockedReasons" :key="reason" class="text-body2 text-weight-medium">{{ reason }}</div>
        <slot />
    </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { BOOKING_DISPLAY_STATUS, type BookingDisplayStatus } from '../../utilities/booking-display-status';
import AppTripStatusChip from '../ui/AppTripStatusChip.vue';

const props = defineProps<{
    headingTag: 'h2' | 'h3';
    name: string;
    departure: string;
    /** Status of the departure, or null when the trip has none yet. */
    voyageStatus: string | null | undefined;
    status: BookingDisplayStatus;
    /** What the status of the booking means, and what to do about it. */
    explanation: string;
    /** « 2 présents sur 4 » */
    attendance: string;
    /** Why an action is missing below. */
    blockedReasons: string[];
}>();

const { t } = useI18n();

const display = computed(() => BOOKING_DISPLAY_STATUS[props.status]);
</script>
