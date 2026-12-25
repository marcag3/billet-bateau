<template>
    <nav class="trip-bar sticky z-10 rounded bg-white shadow-1 px-2 motion-reduce:transition-none"
        :aria-label="t('programsControl.tripBar')">
        <div class="text-caption text-grey-9 min-h-5">{{ rangeLabel }}</div>
        <div ref="scrollerRef" class="overflow-x-auto pb-2 [scrollbar-width:thin]">
            <ul class="flex no-wrap gap-0.5 w-max list-none m-0 p-0">
                <li v-for="item in items" :key="item.id" class="shrink-0">
                    <q-btn flat no-caps padding="0 2px" class="trip-bar-button min-h-11! min-w-14!"
                        :class="{ 'trip-bar-button--visible': item.isVisible, 'trip-bar-button--added': item.isAdded }"
                        :data-visible="item.isVisible ? '' : undefined" :data-trip-section="item.sectionId" @click="emit('go-to-trip', item.id)">
                        <span class="sr-only">{{ item.name }}</span>
                        <span class="column items-center leading-tight" aria-hidden="true">
                            <span class="text-weight-medium whitespace-nowrap">{{ item.time }}</span>
                            <span class="row no-wrap items-center gap-0.5 text-caption leading-tight">
                                <q-icon :name="item.status.icon" size="16px" :style="{ color: item.status.color }" />
                                <span :class="{ 'text-negative text-weight-bold': item.isOverbooked }">{{ item.seats }}</span>
                            </span>
                            <span v-if="item.isLate" class="text-caption leading-tight text-weight-bold whitespace-nowrap"
                                :style="{ color: TRIP_LATE_DISPLAY.color }">{{ t(TRIP_LATE_DISPLAY.labelKey) }}</span>
                        </span>
                    </q-btn>
                </li>
            </ul>
        </div>
    </nav>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { useHorizontalScrollAnchor } from '../../composables/useHorizontalScrollAnchor';
import {
    controlPanelCardOccupiedCount,
    isTripLate,
    plannedDepartureTimes,
    type ControlPanelTripNames,
} from '../../utilities/control-panel-day-board';
import { controlPanelTripSectionId } from '../../utilities/control-panel-trip-card-layout';
import { formatIsoInTimezone } from '../../utilities/program-timezone-datetime';
import { preferredScrollBehavior } from '../../utilities/scroll-behavior';
import { overbookedLabel, seatsTakenLabel, seatsTakenShortLabel } from '../../utilities/seat-labels';
import {
    resolveTripDisplayStatus,
    TRIP_DISPLAY_STATUS,
    TRIP_LATE_DISPLAY,
    tripDisplayStatusLabel,
} from '../../utilities/trip-display-status';

const props = defineProps<{
    cards: readonly ControlPanelTripCardModel[];
    names: Readonly<Record<string, ControlPanelTripNames>>;
    programTimezone: string;
    nowMs: number;
    /** Section ids of the trips whose card is on the screen. */
    visibleSectionIds: readonly string[];
}>();

const emit = defineEmits<{ 'go-to-trip': [tripId: string] }>();

const { t, locale } = useI18n();

const scrollerRef = useTemplateRef<HTMLElement>('scrollerRef');
const tripIds = computed(() => props.cards.map((card) => String(card.trip.id)));
const addedTripIds = ref<ReadonlySet<string>>(new Set());

const items = computed(() =>
    props.cards.map((card) => {
        const id = String(card.trip.id);
        const sectionId = controlPanelTripSectionId(id);
        const taken = controlPanelCardOccupiedCount(card);
        const { capacity } = card.trip;
        const overbooked = overbookedLabel(taken, capacity, t);
        const planned = plannedDepartureTimes(card.trip, card.voyage, props.programTimezone, String(locale.value));
        const time = formatIsoInTimezone(
            String(card.trip.scheduled_departure_at ?? ''),
            props.programTimezone,
            String(locale.value),
            { hour: '2-digit', minute: '2-digit' },
        );
        const name = props.names[id]?.name;
        const isLate = isTripLate(card.trip, card.voyage, props.nowMs);

        return {
            id,
            sectionId,
            time: planned === null ? time : `${time} → ${planned.clock}`,
            status: TRIP_DISPLAY_STATUS[resolveTripDisplayStatus(card.voyage?.status)],
            seats: seatsTakenShortLabel(taken, capacity),
            isOverbooked: overbooked.length > 0,
            isLate,
            isVisible: props.visibleSectionIds.includes(sectionId),
            isAdded: addedTripIds.value.has(id),
            name: [
                ...(planned === null
                    ? [name]
                    : [
                          t('programsControl.tripTime', { time: name }),
                          t('programsControl.plannedDeparture', { time: planned.spoken }),
                      ]),
                tripDisplayStatusLabel(card.voyage?.status, t),
                isLate ? t(TRIP_LATE_DISPLAY.labelKey) : '',
                seatsTakenLabel(taken, capacity, t),
                overbooked,
            ]
                .filter(Boolean)
                .join(', '),
        };
    }),
);

/** « Sorties 4 à 6 sur 17 »: how many trips are off the screen, and on which side. */
const rangeLabel = computed((): string => {
    const count = items.value.filter((item) => item.isVisible).length;
    const from = items.value.findIndex((item) => item.isVisible) + 1;
    return count === 0
        ? ''
        : t(
              'programsControl.tripBarRange',
              { from, to: from + count - 1, total: items.value.length },
              count,
          );
});

/** Points out the trips added to the day on the screen. Those of a day that opens are all new. */
watch(tripIds, (ids, previousIds) => {
    const previous = new Set(previousIds);
    const added = ids.filter((id) => !previous.has(id));
    if (added.length > 0) {
        addedTripIds.value = new Set(added.length < ids.length ? added : []);
    }
});

useHorizontalScrollAnchor(() => scrollerRef.value, 'li', tripIds);

/** Brings the trips on the screen to the middle of the bar, with their neighbours on both sides. */
function centerVisibleTrips(isInstant = false): void {
    const scroller = scrollerRef.value;
    const visible = [...(scroller?.querySelectorAll('[data-visible]') ?? [])];
    if (scroller === null || visible.length === 0) {
        return;
    }
    const view = scroller.getBoundingClientRect();
    const left = visible[0].getBoundingClientRect().left;
    const right = visible[visible.length - 1].getBoundingClientRect().right;
    scroller.scrollBy({
        left: (left + right - view.left - view.right) / 2,
        behavior: isInstant ? 'instant' : preferredScrollBehavior(),
    });
}

/** The bar is in place at once when the page opens. */
watch(
    () => props.visibleSectionIds.join(),
    (_ids, previousIds) => centerVisibleTrips(previousIds === ''),
    { flush: 'post' },
);

defineExpose({ centerVisibleTrips });
</script>

<style scoped>
/* Under the header of the app, which hides when the page scrolls down. */
.trip-bar {
    top: 50px;
    transition: top 0.12s ease-in;
}

:global(.q-layout:has(.q-header--hidden) .trip-bar) {
    top: 0;
}

.trip-bar-button {
    border: 2px solid transparent;
}

.trip-bar-button--visible {
    border-color: var(--q-primary);
}

.trip-bar-button--added {
    animation: trip-bar-added 3s ease-in;
}

@keyframes trip-bar-added {
    from {
        background: color-mix(in srgb, var(--q-primary) 25%, white);
    }
}

/* The tint that Quasar puts on a focused button is too pale to be seen (WCAG 1.4.11), and its own rule against outlines is `!important`. */
.trip-bar-button:focus-visible {
    outline: 2px solid var(--q-primary) !important;
    outline-offset: -5px;
}
</style>
