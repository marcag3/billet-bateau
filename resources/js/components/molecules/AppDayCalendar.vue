<template>
    <!-- QCalendar is a `complementary` landmark without a name, and names hundreds of cells that have no role. -->
    <QCalendarDay ref="calendar" v-model="selectedDate" role="region" :aria-label="label" no-aria bordered
        :view="view" :now="now" :weekdays="weekdays" :no-header="noHeader" date-header="stacked"
        :locale="calendarLocale" hour24-format interval-minutes="30" interval-count="48" interval-height="22"
        :use-navigation="false"
        class="rounded overflow-hidden [&_.q-calendar-day\_\_day-interval]:cursor-pointer [&_.q-calendar-day\_\_day-interval--section]:cursor-pointer"
        @click-time="emit('clickTime', $event)">
        <template v-if="$slots['column-header-after']" #column-header-after="{ scope }">
            <slot name="column-header-after" :scope="scope" />
        </template>
        <template #day-body="{ scope }">
            <!-- QCalendar draws its hours only once it knows its width. -->
            <div class="absolute inset-0 pointer-events-none" @vue:mounted="isGridRendered = true">
                <slot name="day-body" :scope="scope" />
            </div>
        </template>
    </QCalendarDay>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import { useI18n } from "vue-i18n";
import { QCalendarDay } from "@quasar/quasar-ui-qcalendar";
import { useOpeningScroll } from "../../composables/useOpeningScroll";
import type { CalendarClickTimePayload } from "../../composables/useTripsCalendar";

/** The hours of a day or a week. Give it a height: its hours scroll. */
const props = defineProps<{
    label: string;
    view: "day" | "week";
    /** Today, `YYYY-MM-DD`. By default, the day of the device. */
    now?: string;
    weekdays?: number[];
    noHeader?: boolean;
    /** Each time it changes, the hours scroll once to `openingTime`. */
    periodKey: string;
    /** `HH:mm`, or `null` until the events are known. */
    openingTime: string | null;
}>();

/** `YYYY-MM-DD` */
const selectedDate = defineModel<string>({ required: true });

const emit = defineEmits<{ clickTime: [payload: CalendarClickTimePayload] }>();

const { locale } = useI18n();
const calendarLocale = computed(() => (locale.value === "fr" ? "fr-CA" : "en-CA"));

const calendar = useTemplateRef<{ scrollToTime: (time: string) => void }>("calendar");
const isGridRendered = ref(false);

useOpeningScroll(
    computed(() => props.periodKey),
    computed(() => (isGridRendered.value ? props.openingTime : null)),
    (time) => calendar.value?.scrollToTime(time),
);
</script>
