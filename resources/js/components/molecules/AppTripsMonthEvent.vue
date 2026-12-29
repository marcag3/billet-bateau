<template>
    <q-btn dense no-caps size="sm" outline v-bind="tripEventLook(event.isCancelled)" class="@container full-width shrink-0 min-h-[2.3em]! px-[2px]!"
        :aria-label="event.title">
        <!-- In a day too narrow for the time and the icon, the time may take two lines, and the rest hides. -->
        <span class="w-full text-left @max-[6.5em]:leading-[1.2] @min-[6.5em]:truncate"
            :style="{ fontSize: fontSizeToFitTime(halves) }">
            <template v-for="(half, index) in halves" :key="half">{{ index > 0 ? " " : "" }}<span class="inline-block whitespace-nowrap">{{ half }}</span></template>
            <AppTripCancelledIcon v-if="event.isCancelled" />
            <span class="@max-[6.5em]:hidden"> · {{ event.rest }}</span>
        </span>
    </q-btn>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { TripCalendarEvent } from "../../composables/useTripsCalendar";
import { fontSizeToFitTime, timeHalves } from "../../utilities/day-calendar-event-layout";
import { tripEventLook } from "../../utilities/trip-display-status";
import AppTripCancelledIcon from "../ui/AppTripCancelledIcon.vue";

/** A trip in a day of the month. Its time always shows whole, then its icon, then the rest if there is room. */
const props = defineProps<{ event: TripCalendarEvent }>();

const halves = computed(() => timeHalves(props.event.timeLabel));
</script>
