<template>
    <q-btn dense no-caps align="left" outline v-bind="tripEventLook(event.isCancelled)" class="flex-1 min-h-0 w-full items-start *:min-w-0"
        :padding="isNarrow ? '0 2px' : 'xs'" :aria-label="accessibleName">
        <span v-if="!isNarrow" class="line-clamp-2 text-xs leading-tight text-left wrap-anywhere">
            <AppTripCancelledIcon v-if="event.isCancelled" />{{ event.title }}
        </span>
        <span v-else class="w-full text-[11px] text-left wrap-break-word"
            :class="isCompact ? 'overflow-hidden max-h-[calc(var(--lines)*1lh)]' : 'line-clamp-(--lines)'"
            :style="{ '--lines': lines, lineHeight: `${lineHeightPx}px` }">
            <AppTripCancelledIcon v-if="event.isCancelled" />
            <template v-if="isCompact">
                <!-- « 23:30–00:30 », which breaks after the dash first. -->
                <b>{{ hour }}:<wbr>{{ minute }}</b><template v-if="event.laterDayEnd">–<wbr>{{ shortLaterDayEnd(event.laterDayEnd) }}</template>{{ " " }}
                <span v-if="showsProduct" class="line-clamp-(--lines) wrap-anywhere" :style="{ '--lines': lines - 1 }">
                    {{ event.productName }}
                </span>
            </template>
            <template v-else><b>{{ event.timeLabel }}</b> {{ event.shortDescription }}</template>
        </span>
    </q-btn>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { TripCalendarEvent } from "../../composables/useTripsCalendar";
import { shortLaterDayEnd } from "../../utilities/day-calendar-event-layout";
import { tripEventLook } from "../../utilities/trip-display-status";
import AppTripCancelledIcon from "../ui/AppTripCancelledIcon.vue";

const props = defineProps<{
    event: TripCalendarEvent;
    /** Of the block, which follows the duration of the trip. */
    heightPx: number;
    /** In a column of the week: only the time, the product, and the end on a later day. */
    isNarrow: boolean;
}>();

const BORDERS_PX = 2;

/** Tighter in a block of half an hour, for a second line. */
const lineHeightPx = computed(() => (props.heightPx < 30 ? 11 : 13));

/** Whole lines only: the last one ends with « … » when the name is too long. */
const lines = computed(() =>
    Math.max(1, Math.floor((props.heightPx - BORDERS_PX) / lineHeightPx.value)),
);

/** Beside other trips: « 03:16 », which breaks after the hour when it does not fit. */
const isCompact = computed(() => props.isNarrow && props.event.columnCount > 1);
const showsProduct = computed(() => props.event.columnCount === 2 && lines.value > 1);

const hour = computed(() => props.event.time.slice(0, 2));
const minute = computed(() => props.event.time.slice(3));

/** Starts with the text on the screen, for voice control. */
const accessibleName = computed(() => {
    const { title, time, timeLabel, description } = props.event;
    return props.isNarrow ? `${isCompact.value ? time : timeLabel} ${description}` : title;
});
</script>
