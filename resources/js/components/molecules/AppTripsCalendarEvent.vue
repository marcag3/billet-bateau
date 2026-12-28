<template>
    <q-btn dense no-caps align="left" outline v-bind="tripEventLook(event.isCancelled)" class="flex-1 min-h-0 w-full items-start *:min-w-0"
        :padding="isNarrow ? '0 2px' : '0 xs'" :aria-label="accessibleName">
        <span class="w-full text-left"
            :class="[
                isNarrow ? 'wrap-break-word' : 'wrap-anywhere',
                isCompact ? 'overflow-hidden max-h-[calc(var(--lines)*1lh)]' : 'line-clamp-(--lines)',
            ]"
            :style="{ '--lines': lines, fontSize: `${textPx.size}px`, lineHeight: `${textPx.line}px` }">
            <AppTripCancelledIcon v-if="event.isCancelled" />
            <template v-if="isCompact">
                <!-- « 23:30–00:30 », which breaks after the dash first. -->
                <b>{{ hour }}:<wbr>{{ minute }}</b><template v-if="event.laterDayEnd">–<wbr>{{ shortLaterDayEnd(event.laterDayEnd) }}</template>{{ " " }}
                <span v-if="showsProduct" class="line-clamp-(--lines) wrap-anywhere" :style="{ '--lines': lines - 1 }">
                    {{ event.productName }}
                </span>
            </template>
            <template v-else-if="isNarrow"><b>{{ event.timeLabel }}</b> {{ event.shortDescription }}</template>
            <template v-else>{{ event.title }}</template>
        </span>
    </q-btn>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { TripCalendarEvent } from "../../composables/useTripsCalendar";
import { remPx, shortLaterDayEnd, wholeLinesInBlock } from "../../utilities/day-calendar-event-layout";
import { tripEventLook } from "../../utilities/trip-display-status";
import AppTripCancelledIcon from "../ui/AppTripCancelledIcon.vue";

const props = defineProps<{
    event: TripCalendarEvent;
    /** Of the block, which follows the duration of the trip. */
    heightPx: number;
    /** In a column of the week: only the time, the product, and the end on a later day. */
    isNarrow: boolean;
}>();

/** Tighter in a block of half an hour, for a second line. A column of the week is too narrow for a larger text. */
const textPx = computed(() => {
    const isShort = props.heightPx < 30;
    if (props.isNarrow) {
        return { size: 11, line: isShort ? 11 : 13 };
    }
    const scale = remPx() / 16;
    return isShort ? { size: 11 * scale, line: 11 * scale } : { size: 12 * scale, line: 15 * scale };
});

/** Whole lines only: the last one ends with « … » when the text is too long. */
const lines = computed(() => wholeLinesInBlock(props.heightPx, textPx.value.line));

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
