<template>
    <section :id="sectionId" :aria-labelledby="titleId"
        class="trip-card relative isolate snap-start shrink-0 overflow-hidden flex flex-col no-wrap" :style="tripCardSizeStyle">
        <q-resize-observer :debounce="0" @resize="({ height }) => (cardHeightPx = height)" />
        <svg class="absolute inset-0 -z-10 pointer-events-none" :style="tripDisplayStatusStyle" :viewBox="hull.viewBox"
            xmlns="http://www.w3.org/2000/svg">
            <path :d="hull.path" fill="white" stroke="currentColor" stroke-width="3" />
        </svg>

        <div class="shrink-0 mt-14 w-full min-w-0 px-14">
            <div class="text-center min-w-0">
                <!-- One short text per line: the card is narrow at the top. -->
                <div v-if="plannedDeparture !== null" class="text-caption leading-none" aria-hidden="true">
                    {{ t('programsControlAdmin.trip') }}
                </div>
                <h2 :id="titleId" class="text-h6 mx-auto my-0 w-fit" tabindex="-1" data-focus-anchor>
                    <span aria-hidden="true">{{ departureTimeLabel }}</span>
                    <span class="sr-only">{{ accessibleTitle }}</span>
                </h2>
                <template v-if="plannedDeparture !== null">
                    <div class="text-caption leading-none" aria-hidden="true">
                        {{ t('programsControlAdmin.scheduledDeparture') }}
                    </div>
                    <div class="text-h6" aria-hidden="true">{{ plannedDeparture.clock }}</div>
                </template>
                <div class="text-body2 text-weight-medium">{{ seatsLabel }}</div>
                <div v-if="overbooked.length > 0" class="text-body2 text-weight-medium text-negative">
                    {{ overbooked }}
                </div>
                <div aria-hidden="true">
                    <AppTripStatusChip :voyage-status="card.voyage?.status" />
                    <q-chip v-if="isLate" dense :icon="TRIP_LATE_DISPLAY.icon" :label="t(TRIP_LATE_DISPLAY.labelKey)"
                        :style="{ backgroundColor: TRIP_LATE_DISPLAY.color }" text-color="white" />
                </div>
                <div v-if="attendanceCounts.length > 0" class="text-body2">
                    {{ attendanceCounts.join(' · ') }}
                </div>
                <div class="text-body2 ellipsis block max-w-full mx-auto" :title="productTitle" aria-hidden="true">
                    {{ productTitle }}
                </div>
                <div v-if="timeOnWaterLabel.length > 0" class="text-body2">{{ timeOnWaterLabel }}</div>
            </div>
        </div>

        <q-card-actions v-if="!isTripFinished(card.voyage)" class="shrink-0 mx-22">
            <q-btn v-if="showDepart" class="col min-h-11!" color="primary" no-caps :label="t('programsControl.depart')"
                :aria-label="t('programsControl.departName', { departure: names.departure })"
                @click="emit('open-depart')" />
            <q-btn v-if="showArrive" class="col min-h-11!" color="primary" no-caps :label="t('programsControl.arrive')"
                :aria-label="forDeparture(t('programsControl.arrive'))" @click="emit('arrive')" />
        </q-card-actions>

        <div v-if="showReleaseSeats" class="shrink-0 mx-22 mb-2">
            <q-btn class="full-width min-h-11!" outline dense no-caps color="primary"
                :label="releaseSeatsLabel" :aria-label="forDeparture(releaseSeatsLabel)"
                @click="emit('release-seats')" />
        </div>

        <div class="grow mx-10 mt-4 mb-10">
            <q-list separator>
                <AppControlPanelManifestEntry v-for="entry in manifestEntries" :key="entry.key" :entry="entry"
                    :ticket-type-titles-by-id="ticketTypeTitlesById ?? {}" :departure="names.departure"
                    :is-other-day="isOtherDay"
                    @open-booking="onOpenBooking(entry)"
                    @check-in="(tickets) => onCheckIn(entry, tickets)"
                    @remove-booking="onRemoveBooking(entry)"
                    @remove-person="(person) => onRemovePerson(entry, person)" />
                <q-item v-if="canAddWalkIn">
                    <q-item-section>
                        <q-btn outline no-caps color="primary" icon="add" padding="xs" class="min-h-11!"
                            :aria-label="forDeparture(t('programsControl.addWalkInSeats', { seats: seatsFree }))"
                            @click="emit('open-walk-in')">
                            <span class="col">{{ t('programsControl.walkInSeats', { seats: seatsFree }) }}</span>
                        </q-btn>
                    </q-item-section>
                </q-item>
            </q-list>
            <p v-if="absentGuestsNotice" class="text-body2 text-center mt-2! mb-0!">{{ absentGuestsNotice }}</p>
        </div>

        <div class="shrink-0 mx-10 mb-14 min-h-11 text-center min-w-0">
            <template v-if="showDepartedAssignment">
                <div class="text-body2 ellipsis block max-w-full" :title="departedGuideLabel">
                    {{ departedGuideLabel }}
                </div>
                <div class="text-body2 ellipsis block max-w-full" :title="departedBoatLabel">
                    {{ departedBoatLabel }}
                </div>
            </template>
            <AppMoreActionsMenu v-if="canCancel || canRevertDepart" :name="forDeparture(t('programsControl.moreActionsTrip'))"
                :label="t('programsControl.moreActions')">
                <q-item v-if="canRevertDepart" clickable class="text-negative"
                    :aria-label="forDeparture(t('programsControlAdmin.revertDepart'))" @click="emit('revert-depart')">
                    <q-item-section avatar>
                        <q-icon name="undo" />
                    </q-item-section>
                    <q-item-section>{{ t('programsControlAdmin.revertDepart') }}</q-item-section>
                </q-item>
                <q-item v-else clickable class="text-negative" :aria-label="forDeparture(t('programsControl.cancelTrip'))"
                    @click="emit('cancel')">
                    <q-item-section avatar>
                        <q-icon name="cancel" />
                    </q-item-section>
                    <q-item-section>{{ t('programsControl.cancelTrip') }}</q-item-section>
                </q-item>
            </AppMoreActionsMenu>
            <q-btn v-if="showUncancel" flat dense no-caps color="primary" class="min-h-11!"
                :label="t('programsControl.uncancelTrip')"
                :aria-label="forDeparture(t('programsControl.uncancelTrip'))" @click="emit('uncancel')" />
        </div>
    </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCancellationDialogs } from '../../composables/useCancellationDialogs';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import {
    buildManifestEntries,
    manifestStateCounts,
    type ControlPanelBookingTicketRow,
    type ManifestEntry,
    type ManifestPerson,
} from '../../utilities/control-panel-manifest';
import {
    controlPanelCardOccupiedCount,
    controlPanelProductTitle,
    isTripLate,
    otherDayOfTrip,
    plannedDepartureTimes,
    resolveControlPanelDepartedAssignmentLabels,
    type ControlPanelTripNames,
} from '../../utilities/control-panel-day-board';
import { formatIsoInTimezone } from '../../utilities/program-timezone-datetime';
import { formatWaterRouteDurationLabel } from '../../utilities/public-booking-trip-display';
import {
    CONTROL_PANEL_TRIP_CARD_MIN_HEIGHT_PX,
    CONTROL_PANEL_TRIP_CARD_WIDTH_PX,
    controlPanelTripSectionId,
    tripCardHull,
} from '../../utilities/control-panel-trip-card-layout';
import { overbookedLabel, seatsFreeLabel, seatsTakenLabel } from '../../utilities/seat-labels';
import {
    resolveTripDisplayStatus,
    TRIP_DISPLAY_STATUS,
    TRIP_LATE_DISPLAY,
    tripDisplayStatusLabel,
} from '../../utilities/trip-display-status';
import { canDoVoyageAction, isBeforeDeparture, isDepartureOffered, isTripFinished } from '../../utilities/trip-voyage';
import AppMoreActionsMenu from '../ui/AppMoreActionsMenu.vue';
import AppTripStatusChip from '../ui/AppTripStatusChip.vue';
import AppControlPanelManifestEntry from './AppControlPanelManifestEntry.vue';

const tripCardSizeStyle = {
    minHeight: `${CONTROL_PANEL_TRIP_CARD_MIN_HEIGHT_PX}px`,
    width: `${CONTROL_PANEL_TRIP_CARD_WIDTH_PX}px`,
};

const props = defineProps<{
    card: ControlPanelTripCardModel;
    names: ControlPanelTripNames;
    programTimezone: string;
    nowMs: number;
    boatNamesById?: Readonly<Record<string, string>>;
    guideNamesById?: Readonly<Record<string, string>>;
    ticketTypeTitlesById?: Readonly<Record<string, string>>;
}>();

const emit = defineEmits<{
    'open-depart': [];
    arrive: [];
    'revert-depart': [];
    cancel: [];
    uncancel: [];
    'open-walk-in': [];
    'remove-booking': [bookingId: string, announced: { isEmailAnnounced: boolean }];
    'remove-passenger': [passengerId: string];
    'check-in-booking': [bookingId: string, tickets: ControlPanelBookingTicketRow[]];
    'release-seats': [];
    'open-booking': [bookingId: string];
}>();
const { t, locale } = useI18n();
const { confirmCancelBooking, confirmRemovePassenger } = useCancellationDialogs();

const cardHeightPx = ref(CONTROL_PANEL_TRIP_CARD_MIN_HEIGHT_PX);
const hull = computed(() => tripCardHull(cardHeightPx.value));

const sectionId = computed(() => controlPanelTripSectionId(String(props.card.trip.id)));
const titleId = computed(() => `${sectionId.value}-title`);

const productTitle = computed(() => controlPanelProductTitle(props.card.trip));

const statusLabel = computed(() => tripDisplayStatusLabel(props.card.voyage?.status, t));

const isLate = computed(() => isTripLate(props.card.trip, props.card.voyage, props.nowMs));

const plannedDeparture = computed(() =>
    plannedDepartureTimes(props.card.trip, props.card.voyage, props.programTimezone, String(locale.value)),
);

const accessibleTitle = computed((): string => {
    const { name } = props.names;
    const times =
        plannedDeparture.value === null
            ? [name]
            : [
                  t('programsControl.tripTime', { time: name }),
                  t('programsControl.plannedDeparture', { time: plannedDeparture.value.spoken }),
              ];
    const late = isLate.value ? [t(TRIP_LATE_DISPLAY.labelKey)] : [];
    return [...times, statusLabel.value, ...late].join(', ');
});

const timeOnWaterLabel = computed((): string => {
    const minutes = props.card.timeOnWaterMinutes;
    return minutes == null
        ? ''
        : t('programsControl.timeOnWater', { duration: formatWaterRouteDurationLabel(minutes, t) });
});

const departureTimeLabel = computed((): string => {
    const raw = props.card.trip.scheduled_departure_at;
    if (raw == null || String(raw).trim() === '') {
        return '—';
    }
    try {
        return formatIsoInTimezone(String(raw), props.programTimezone, String(locale.value), {
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return String(raw);
    }
});

const passengerCount = computed((): number => controlPanelCardOccupiedCount(props.card));

const tripCapacity = computed((): number | null => {
    const cap = props.card.trip.capacity;
    if (cap == null || !Number.isFinite(Number(cap))) {
        return null;
    }
    return Math.max(0, Math.floor(Number(cap)));
});

const seatsLabel = computed((): string =>
    seatsTakenLabel(passengerCount.value, tripCapacity.value, t),
);

const overbooked = computed((): string =>
    overbookedLabel(passengerCount.value, tripCapacity.value, t),
);

const tripDisplayStatus = computed(() => resolveTripDisplayStatus(props.card.voyage?.status));

const tripDisplayStatusStyle = computed((): { color: string } => ({
    color: TRIP_DISPLAY_STATUS[tripDisplayStatus.value].color,
}));

const canAddWalkIn = computed(
    () =>
        canDoVoyageAction(props.card.voyage, 'addBooking') &&
        tripCapacity.value != null &&
        passengerCount.value < tripCapacity.value,
);

const seatsFree = computed((): string =>
    seatsFreeLabel(passengerCount.value, tripCapacity.value, t),
);

const manifestEntries = computed((): ManifestEntry[] =>
    buildManifestEntries(props.card, tripCapacity.value),
);

/** Present (or on board when the trip was cancelled), expected and absent. Seats given away and cancelled bookings are only in the list. */
const attendanceCounts = computed((): string[] =>
    manifestStateCounts(
        manifestEntries.value
            .flatMap((entry) => entry.people)
            .filter((person) => person.state !== 'released' && person.state !== 'cancelled'),
        t,
    ),
);

/** Said once for the card: each absent guest has the same reason. */
const absentGuestsNotice = computed((): string => {
    const block = manifestEntries.value.find(({ people }) => people.some(({ state }) => state === 'absent'))?.cancelBlock;
    return block == null ? '' : t(block);
});

const pendingTickets = computed(() =>
    props.card.pendingBookingGroups.flatMap((group) => group.tickets),
);

const releaseSeatsLabel = computed(() =>
    t('programsControl.releaseSeats', { count: pendingTickets.value.length }),
);

const showReleaseSeats = computed(
    () =>
        pendingTickets.value.length > 0 &&
        canDoVoyageAction(props.card.voyage, 'releaseSeats', { trip: props.card.trip, nowMs: props.nowMs }),
);

const isOtherDay = computed(
    () => otherDayOfTrip(props.card.trip, props.programTimezone, props.nowMs) !== null,
);

const showDepart = computed(() => isDepartureOffered(props.card.voyage));

const showArrive = computed(() => canDoVoyageAction(props.card.voyage, 'arrive'));

const canRevertDepart = computed(() => canDoVoyageAction(props.card.voyage, 'revertDeparture'));

const canCancel = computed(() => canDoVoyageAction(props.card.voyage, 'cancel'));

const showUncancel = computed(() =>
    canDoVoyageAction(props.card.voyage, 'uncancel', {
        trip: props.card.trip,
        timezone: props.programTimezone,
        nowMs: props.nowMs,
    }),
);

/** On a cancelled trip too. */
const showDepartedAssignment = computed(() => !isBeforeDeparture(props.card.voyage));

const departedAssignmentLabels = computed(() =>
    resolveControlPanelDepartedAssignmentLabels(
        props.card.initialBoatIds,
        props.card.initialGuideIds,
        props.boatNamesById ?? {},
        props.guideNamesById ?? {},
    ),
);

const departedGuideLabel = computed(() => departedAssignmentLabels.value.guideLabel);

const departedBoatLabel = computed(() => departedAssignmentLabels.value.boatLabel);

function forDeparture(action: string): string {
    return t('programsControl.actionForDeparture', { action, departure: props.names.departure });
}

function onOpenBooking(entry: ManifestEntry): void {
    if (entry.bookingId != null) {
        emit('open-booking', entry.bookingId);
    }
}

function onCheckIn(entry: ManifestEntry, tickets: ControlPanelBookingTicketRow[]): void {
    if (entry.bookingId != null) {
        emit('check-in-booking', entry.bookingId, tickets);
    }
}

function onRemoveBooking(entry: ManifestEntry): void {
    const { bookingId } = entry;
    if (bookingId == null) {
        return;
    }
    void confirmCancelBooking({
        bookingId,
        name: entry.name,
        ticketCount: entry.people.length,
        departure: props.names.departure,
        onOk: (announced) => emit('remove-booking', bookingId, announced),
    });
}

function onRemovePerson(entry: ManifestEntry, person: ManifestPerson): void {
    const { passengerId } = person;
    if (passengerId == null) {
        return;
    }
    confirmRemovePassenger({
        name: person.name,
        hasBooking: entry.bookingId != null,
        onOk: () => emit('remove-passenger', passengerId),
    });
}
</script>

<style scoped>
/* The tint that Quasar puts on a focused button is too pale to be seen (WCAG 1.4.11), and its own rule against outlines is `!important`. */
.trip-card :deep(:focus-visible) {
    outline: 2px solid var(--q-primary) !important;
    outline-offset: 2px;
}
</style>
