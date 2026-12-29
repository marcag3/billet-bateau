<template>
    <q-btn dense no-caps align="left" outline v-bind="tripEventLook(event.isCancelled)"
        class="[container-type:size] flex-1 min-h-0 w-full items-start *:min-w-0" :style="text.style"
        :padding="isCompact ? '0 1px' : isNarrow ? '0 2px' : '0 xs'" :aria-label="accessibleName">
        <span v-if="isCompact" class="compact w-full min-w-0 px-px text-left overflow-hidden max-h-[calc(var(--lines)*1lh)]">
            <!-- « 23:30–00:30 », which breaks after the dash first. -->
            <b>{{ hour }}<span class="colon">:</span><wbr>{{ minute }}</b><span v-if="event.laterDayEnd" class="end">–<wbr><span class="inline-block">{{ shortLaterDayEnd(event.laterDayEnd) }}</span></span>
            <AppTripCancelledIcon v-if="event.isCancelled" class="icon" />{{ " " }}
            <span v-if="showsProduct" class="line-clamp-(--lines) wrap-anywhere" :style="{ '--lines': text.lines - 1 }">
                {{ event.productName }}
            </span>
        </span>
        <span v-else-if="isNarrow" class="w-full min-w-0 text-left wrap-anywhere line-clamp-(--lines)" :style="{ fontSize: fontSizeToFitTime(halves) }">
            <b>{{ halves.join(" ") }}</b><AppTripCancelledIcon v-if="event.isCancelled" />{{ " " }}
            <!-- In a column of a phone, the time takes two lines. A cut text after them would take the place of the icon. -->
            <span :class="{ '@max-[5em]:hidden': text.lines < 3 }">{{ event.shortDescription }}</span>
        </span>
        <AppCalendarEventText v-else :time="event.timeLabel" :rest="event.rest" :lines="text.lines">
            <template #after-time><AppTripCancelledIcon v-if="event.isCancelled" /></template>
        </AppCalendarEventText>
    </q-btn>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { TripCalendarEvent } from "../../composables/useTripsCalendar";
import { DAY_EVENT_TEXT, fitEventText, fontSizeToFitTime, scaledTextSize, shortLaterDayEnd, timeHalves } from "../../utilities/day-calendar-event-layout";
import { tripEventLook } from "../../utilities/trip-display-status";
import AppCalendarEventText from "../ui/AppCalendarEventText.vue";
import AppTripCancelledIcon from "../ui/AppTripCancelledIcon.vue";

const props = defineProps<{
    event: TripCalendarEvent;
    /** Of the block, which follows the duration of the trip. */
    heightPx: number;
    /** In a column of the week: only the time, the product, and the end on a later day. */
    isNarrow: boolean;
}>();

const SHORT_TEXT = { fontPx: 11, linePx: 11 };
const NARROW_TEXT = { fontPx: 11, linePx: 13 };

/** Tighter in a block of half an hour, for a second line. A column of the week is too narrow for a larger text. */
const text = computed(() => {
    const isShort = props.heightPx < 30;
    const size = props.isNarrow
        ? (isShort ? SHORT_TEXT : NARROW_TEXT)
        : scaledTextSize(isShort ? SHORT_TEXT : DAY_EVENT_TEXT);

    return fitEventText(props.heightPx, size);
});

/** Beside other trips: « 03:16 », which breaks after the hour when it does not fit. */
const isCompact = computed(() => props.isNarrow && props.event.columnCount > 1);
const showsProduct = computed(() => props.event.columnCount === 2 && text.value.lines > 1);

const hour = computed(() => props.event.time.slice(0, 2));
const minute = computed(() => props.event.time.slice(3));

/** Between which the time of a trip alone in its column may break. */
const halves = computed(() => timeHalves(props.event.timeLabel));

/** Starts with the text on the screen, for voice control. */
const accessibleName = computed(() => {
    const { title, time, timeLabel, description } = props.event;
    return props.isNarrow ? `${isCompact.value ? time : timeLabel} ${description}` : title;
});
</script>

<style scoped>
/* `em` is the size of the text of the button here, and in the conditions. Two digits are 1.2em wide: the hour, over the minutes. */
.compact {
    font-size: min(1em, 77cqw);
}

@container (1em <= width < 1.5em) {
    .compact {
        padding: 0;
    }

    .colon {
        display: none;
    }
}

/*
 * Too narrow for two digits: the time goes down the block, on one line, without its end on a later day. Digits are 0.7em tall, and the time 2.7em long.
 * Not with `writing-mode`, which Safari and Firefox lay out differently in a block this small.
 */
@container (width < 1em) {
    .compact {
        position: absolute;
        top: 1px;
        left: calc(100% - 1px);
        width: calc(100cqh - 2px);
        height: 100%;
        max-height: none;
        padding: 0.1em 0 0; /* Browsers draw digits this small a little too high. */
        font-size: min(1em, 125cqw, 0.36 * (100cqh - 2px));
        line-height: 100cqw;
        white-space: nowrap;
        transform: rotate(90deg);
        transform-origin: top left;
    }

    .end,
    .icon {
        display: none;
    }
}
</style>
