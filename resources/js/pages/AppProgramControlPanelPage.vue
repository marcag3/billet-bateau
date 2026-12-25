<template>
    <q-page ref="pageRef" class="p-4 column no-wrap overflow-x-clip">
        <AppPageHeader :title="t('programsControl.title')" class="mb-2 shrink-0" />

        <AppControlPanelDayToolbar v-model:selected-date-ymd="selectedDateYmd" class="shrink-0"
            v-model:show-finished-trips="showFinishedTrips" :stats="dayStats" :trip-date-ymds="tripDateYmds"
            :finished-trip-count="finishedTripCount"
            :program-start-date-ymd="programDateBounds.startYmd" :program-end-date-ymd="programDateBounds.endYmd"
            @prev-day="shiftSelectedDay(-1)" @next-day="shiftSelectedDay(1)" @go-today="showToday" />

        <AppProgramTimezoneNotice :timezone="programTimezone" class="shrink-0" />

        <template v-if="visibleTripCards.length === 0">
            <p class="text-body1 text-grey-9" tabindex="-1" data-focus-anchor>
                {{ emptyDayMessage }}
            </p>
            <q-btn v-if="nextTripDay != null" outline no-caps color="primary" icon-right="arrow_forward"
                class="self-start min-h-11!" :label="t('programsControl.nextTripDay', { date: nextTripDay.label })"
                @click="selectedDateYmd = nextTripDay.ymd" />
        </template>

        <AppControlPanelTripBar v-if="visibleTripCards.length > 1" ref="tripBarRef" class="shrink-0 mb-2"
            :cards="visibleTripCards" :names="tripNames" :program-timezone="programTimezone" :now-ms="nowMs"
            :visible-section-ids="visibleSectionIds" @go-to-trip="goToTrip" />

        <!-- The margin is the height of the app header and of the bar of trips, which stay above the cards. -->
        <div v-if="visibleTripCards.length > 0" ref="laneRef"
            class="relative min-w-0 w-full overflow-x-auto snap-x snap-mandatory scroll-mt-38"
            @scroll.passive="measureAfterScroll">
            <q-resize-observer @resize="measure" />
            <div class="flex no-wrap items-start w-max">
                <AppControlPanelTripCard v-for="item in visibleTripCards" :key="String(item.trip.id)" :card="item"
                    :names="tripNames[String(item.trip.id)]"
                    :program-timezone="programTimezone" :boat-names-by-id="boatNamesById"
                    :guide-names-by-id="guideNamesById" :ticket-type-titles-by-id="ticketTypeTitlesById"
                    :now-ms="nowMs" @open-depart="openDepartModal(item)"
                    @arrive="confirmArrive(item)" @revert-depart="confirmRevertDepart(item)"
                    @cancel="confirmCancel(item)" @uncancel="confirmUncancel(item)" @open-walk-in="openWalkInModal(item)"
                    @remove-booking="cancelBooking"
                    @undo-check-in-passenger="(passengerId) => undoCheckInForPassenger(passengerId, item.passengers)"
                    @remove-passenger="(passengerId) => removePassenger(passengerId)"
                    @check-in-booking="(bookingId, tickets) => onCheckInBooking(item, bookingId, tickets)"
                    @release-seats="openReleaseSeatsDialog(item)"
                    @open-booking="openBookingModal" />
            </div>
        </div>

        <AppControlPanelWalkInBookingDialog v-model:open="walkInDialogOpen" :ticket-type-options="ticketTypeOptions"
            :format-ticket-type-price="formatTicketTypePrice" :booking-questions="bookingQuestions"
            :departure="tripNames[walkInTripId]?.departure ?? ''" :unavailable-reason="walkInUnavailableReason"
            :other-day-notice="otherDayNotice(walkInCard?.trip)"
            :booked-count="walkInOccupiedCount"
            :trip-capacity="walkInTripCapacity" :ticket-constraints="walkInTicketConstraints" @confirm="onConfirmWalkIn" @hide="restoreAfterDialog" />

        <AppControlBookingEditDialog v-model:open="bookingEditDialogOpen" :booking-id="bookingEditId"
            @hide="restoreAfterDialog" />

        <AppControlPanelTicketSelectDialog v-model:open="checkInDialogOpen" :tickets="checkInTickets"
            :title="t('programsControl.checkInWhoIsHere')" :notice="otherDayNotice(checkInCard?.trip)"
            :confirm-label="(count) => t('programsControl.checkInCount', { count })" :cancel-label="t('common.cancel')"
            :ticket-type-titles-by-id="ticketTypeTitlesById" @confirm="onConfirmCheckIn"
            @hide="restoreAfterDialog" />

        <AppControlPanelTicketSelectDialog v-model:open="releaseDialogOpen" :tickets="releaseTickets"
            :title="t('programsControl.releaseSeatsTitle')" :message="t('programsControl.releaseSeatsMessage')"
            :confirm-label="(count) => t('programsControl.releaseSeats', { count })"
            :cancel-label="t('programsControl.keepSeats')"
            :ticket-type-titles-by-id="ticketTypeTitlesById" @confirm="releaseSeats"
            @hide="restoreAfterDialog" />

        <AppControlPanelStartVoyageModal v-model:open="departModalOpen" :boat-options="boatOptions"
            :guide-options="guideOptions" :initial-boat-ids="departCard?.initialBoatIds ?? []"
            :initial-guide-ids="departCard?.initialGuideIds ?? []"
            :departure-times="departTimes" :boarded-count="departCounts.boarded" :booked-count="departCounts.expected"
            :submitting="departSubmitting" @confirm="onConfirmDepart" @hide="restoreAfterDialog" />

        <AppOnWaterConflictDialog ref="conflictDialog" :voyages-on-water="voyagesOnWater" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useQuasar, type QPage } from "quasar";
import { useLiveQuery } from "@tanstack/vue-db";
import { eq } from "@tanstack/db";
import { usePageLayout } from "../composables/usePageLayout";
import {
    useControlPanelDayBoard,
    type ControlPanelTripCardModel,
} from "../composables/useControlPanelDayBoard";
import { useControlPanelFocus } from "../composables/useControlPanelFocus";
import { useControlPanelTripLane } from "../composables/useControlPanelTripLane";
import { useOpeningScroll } from "../composables/useOpeningScroll";
import { useControlPanelVoyageOps } from "../composables/useControlPanelVoyageOps";
import type { VoyageUndoInput } from "../composables/useControlVoyageAdminOps";
import { useControlPanelWalkInBooking } from "../composables/useControlPanelWalkInBooking";
import { useControlPanelCheckIn } from "../composables/useControlPanelCheckIn";
import { useControlPanelUndoCheckIn } from "../composables/useControlPanelUndoCheckIn";
import { useControlPanelSeatRelease } from "../composables/useControlPanelSeatRelease";
import { useCurrentTime } from "../composables/useCurrentTime";
import { useCancellationDialogs } from "../composables/useCancellationDialogs";
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { useOnWaterVoyages } from "../composables/useOnWaterVoyages";
import { useOtherDayBoarding } from "../composables/useOtherDayBoarding";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppControlPanelDayToolbar from "../components/control-panel/AppControlPanelDayToolbar.vue";
import AppControlPanelTripBar from "../components/control-panel/AppControlPanelTripBar.vue";
import AppProgramTimezoneNotice from "../components/molecules/AppProgramTimezoneNotice.vue";
import AppControlPanelTripCard from "../components/control-panel/AppControlPanelTripCard.vue";
import AppControlPanelStartVoyageModal from "../components/control-panel/AppControlPanelStartVoyageModal.vue";
import AppOnWaterConflictDialog from "../components/control-panel/AppOnWaterConflictDialog.vue";
import AppControlPanelTicketSelectDialog from "../components/control-panel/AppControlPanelTicketSelectDialog.vue";
import AppControlPanelWalkInBookingDialog from "../components/control-panel/AppControlPanelWalkInBookingDialog.vue";
import AppControlBookingEditDialog from "../components/control-panel/AppControlBookingEditDialog.vue";
import type { ControlPanelSelectOption } from "../components/control-panel/AppControlPanelStartVoyageModal.vue";
import type { WalkInBookingConfirmPayload } from "../components/control-panel/AppControlPanelWalkInBookingDialog.vue";
import type { BookingTicketTypeOption } from "../models/public-booking/public-booking.types";
import { parseTripTicketConstraints } from "../utilities/trip-ticket-constraints";
import { formatTicketTypePrice as formatTicketTypePriceUtil } from "../utilities/ticket-type-display";
import { formatSpokenTime, formatYmd } from "../utilities/program-timezone-datetime";
import { preferredScrollBehavior } from "../utilities/scroll-behavior";
import {
    isControlPanelManifestModifiable,
    type ControlPanelBookingTicketRow,
} from "../utilities/control-panel-manifest";
import {
    computeControlPanelDayStatsFromCards,
    controlPanelCardOccupiedCount,
    controlPanelDepartureCounts,
    controlPanelOpeningTripId,
    controlPanelTripNames,
    isControlPanelTripFinished,
    nextTripDateYmd,
    plannedDepartureTimes,
} from "../utilities/control-panel-day-board";

const { t, locale } = useI18n();
const route = useRoute();
const $q = useQuasar();
const { confirm } = useConfirmDialog();
const { confirmCancelTrip, confirmUncancelTrip, confirmRevertDeparture } = useCancellationDialogs();
const powersync = getAppPowerSyncContext();

usePageLayout({ documentTitleKey: "programsControl.title" });

const programId = computed(() => String(route.params.programId ?? "").trim());
const nowMs = useCurrentTime();

const {
    selectedDateYmd,
    todayYmd,
    isReady,
    showFinishedTrips,
    tripCards,
    findTripCard,
    tripDateYmds,
    programDateBounds,
    programTimezone,
    bookingQuestions,
    shiftSelectedDay,
    goToToday,
} = useControlPanelDayBoard(programId, nowMs);

const { otherDayOf, otherDayNotice, confirmOtherDay } = useOtherDayBoarding(programTimezone, nowMs);

const { voyagesOnWater, onWaterMark } = useOnWaterVoyages(programTimezone);
const conflictDialog = useTemplateRef<InstanceType<typeof AppOnWaterConflictDialog>>("conflictDialog");

const visibleTripCards = computed(() => {
    if (showFinishedTrips.value) {
        return tripCards.value;
    }
    return tripCards.value.filter((card) => !isControlPanelTripFinished(card.voyage));
});

const finishedTripCount = computed(
    () => tripCards.value.filter((card) => isControlPanelTripFinished(card.voyage)).length,
);

const tripNames = computed(() =>
    controlPanelTripNames(
        tripCards.value.map((card) => card.trip),
        programTimezone.value,
        String(locale.value),
    ),
);

const dayStats = computed(() =>
    computeControlPanelDayStatsFromCards(tripCards.value, selectedDateYmd.value),
);

const emptyDayMessage = computed((): string => {
    if (tripCards.value.length > 0 && visibleTripCards.value.length === 0) {
        return t("programsControl.allTripsFinishedHidden");
    }
    return t("programsControl.emptyDay");
});

const nextTripDay = computed((): { ymd: string; label: string } | null => {
    const ymd = nextTripDateYmd(tripDateYmds.value, selectedDateYmd.value);
    if (ymd == null) {
        return null;
    }
    const isSameYear = ymd.slice(0, 4) === selectedDateYmd.value.slice(0, 4);
    return {
        ymd,
        label: formatYmd(ymd, String(locale.value), {
            day: "numeric",
            month: "long",
            ...(!isSameYear && { year: "numeric" }),
        }),
    };
});

const { startDeparture, markArrival, revertDeparture, removePassenger, cancelTrip, uncancelTrip } =
    useControlPanelVoyageOps();
const { addWalkInBooking, cancelBooking } = useControlPanelWalkInBooking();
const { checkInBooking } = useControlPanelCheckIn();
const { undoCheckInForPassenger } = useControlPanelUndoCheckIn();
const { releaseSeats } = useControlPanelSeatRelease();

const boatsCollection = powersync.collections.boats;
const guidesCollection = powersync.collections.guides;
const ticketTypesCollection = powersync.collections.ticket_types;

const { data: boatsRaw } = useLiveQuery(
    (queryBuilder) => {
        const col = boatsCollection.value;
        const pid = programId.value.trim();
        if (!col || pid.length === 0) {
            return undefined;
        }
        return queryBuilder
            .from({ b: col })
            .where(({ b }) => eq(b.program_id, pid));
    },
    [boatsCollection, programId],
);

const { data: guidesRaw } = useLiveQuery(
    (queryBuilder) => {
        const col = guidesCollection.value;
        if (!col) {
            return undefined;
        }
        return queryBuilder.from({ g: col });
    },
    [guidesCollection],
);

const { data: ticketTypesRaw } = useLiveQuery(
    (queryBuilder) => {
        const col = ticketTypesCollection.value;
        const pid = programId.value.trim();
        if (!col || pid.length === 0) {
            return undefined;
        }
        return queryBuilder
            .from({ tt: col })
            .where(({ tt }) => eq(tt.program_id, pid));
    },
    [ticketTypesCollection, programId],
);

const boatOptions = computed((): ControlPanelSelectOption[] => {
    return ((boatsRaw.value ?? []) as Record<string, unknown>[]).map((b) => {
        const cap = b.capacity != null ? ` · ${t("seats.capacity", { cap: Number(b.capacity) })}` : "";
        return {
            value: String(b.id),
            label: `${String(b.name ?? "")}${onWaterMark(String(b.id))}${cap}`,
        };
    });
});

const guideOptions = computed((): ControlPanelSelectOption[] => {
    return ((guidesRaw.value ?? []) as Record<string, unknown>[]).map((g) => ({
        value: String(g.id),
        label: `${String(g.name ?? "")}${onWaterMark(String(g.id))}`,
    }));
});

const boatNamesById = computed((): Record<string, string> => {
    const names: Record<string, string> = {};
    for (const boat of (boatsRaw.value ?? []) as Record<string, unknown>[]) {
        const id = String(boat.id ?? "").trim();
        if (id.length === 0) {
            continue;
        }
        names[id] = String(boat.name ?? "").trim() || "—";
    }
    return names;
});

const guideNamesById = computed((): Record<string, string> => {
    const names: Record<string, string> = {};
    for (const guide of (guidesRaw.value ?? []) as Record<string, unknown>[]) {
        const id = String(guide.id ?? "").trim();
        if (id.length === 0) {
            continue;
        }
        names[id] = String(guide.name ?? "").trim() || "—";
    }
    return names;
});

const ticketTypeOptions = computed((): BookingTicketTypeOption[] => {
    return ((ticketTypesRaw.value ?? []) as Record<string, unknown>[]).map((tt) => ({
        id: String(tt.id),
        title: String(tt.title ?? ""),
        price_cents: tt.price_cents != null ? Number(tt.price_cents) : null,
        is_pay_what_you_can: Boolean(tt.is_pay_what_you_can),
        min_per_purchase: Number(tt.min_per_purchase ?? 0),
        max_per_purchase: tt.max_per_purchase != null ? Number(tt.max_per_purchase) : null,
        depends_on_ticket_type_id:
            tt.depends_on_ticket_type_id != null ? String(tt.depends_on_ticket_type_id) : null,
        max_per_reference_ticket:
            tt.max_per_reference_ticket != null ? Number(tt.max_per_reference_ticket) : null,
    })).sort((a, b) => a.title.localeCompare(b.title, String(locale.value)));
});

const ticketTypeTitlesById = computed((): Record<string, string> =>
    Object.fromEntries(ticketTypeOptions.value.map((option) => [option.id, option.title])),
);

function formatTicketTypePrice(tt: BookingTicketTypeOption): string {
    return formatTicketTypePriceUtil(tt, String(locale.value), t);
}

const departModalOpen = ref(false);
const departSubmitting = ref(false);
const departCard = ref<ControlPanelTripCardModel | null>(null);
const departCounts = computed(() =>
    departCard.value == null
        ? { boarded: 0, expected: 0 }
        : controlPanelDepartureCounts(departCard.value),
);

const departTimes = computed((): string[] => {
    const card = departCard.value;
    const planned =
        card == null
            ? null
            : plannedDepartureTimes(card.trip, card.voyage, programTimezone.value, String(locale.value));
    if (card == null || planned === null) {
        return [];
    }
    const tripTime = formatSpokenTime(
        String(card.trip.scheduled_departure_at),
        programTimezone.value,
        String(locale.value),
    );
    return [
        t("programsControl.tripTime", { time: tripTime }),
        t("programsControl.plannedDeparture", { time: planned.spoken }),
    ];
});

const walkInDialogOpen = ref(false);
const walkInTripId = ref("");

/** Follows the live card: seats can be taken by another device while the form is being filled. */
const walkInCard = computed(() => findTripCard(walkInTripId.value));

const walkInOccupiedCount = computed((): number =>
    walkInCard.value == null ? 0 : controlPanelCardOccupiedCount(walkInCard.value),
);

/** The trip can leave, arrive or be cancelled on another device while the form is being filled. */
const walkInUnavailableReason = computed((): string => {
    if (walkInCard.value == null) {
        return t("programsControl.walkInTripGone");
    }
    if (isControlPanelTripFinished(walkInCard.value.voyage)) {
        return t("programsControl.walkInTripFinished");
    }
    return isControlPanelManifestModifiable(walkInCard.value.voyage) ? "" : t("programsControl.walkInTripLeft");
});

const checkInDialogOpen = ref(false);
const checkInTripId = ref("");
const checkInTickets = ref<ControlPanelBookingTicketRow[]>([]);
const checkInCard = computed(() => findTripCard(checkInTripId.value));

/**
 * Staff who catch up on the attendance of yesterday board guest after guest: they confirm the date once,
 * and again once the panel has shown another day.
 */
const confirmedOtherDayYmd = ref<string | null>(null);
watch([selectedDateYmd, todayYmd], () => {
    confirmedOtherDayYmd.value = null;
});

const releaseDialogOpen = ref(false);
const releaseTickets = ref<ControlPanelBookingTicketRow[]>([]);

const bookingEditDialogOpen = ref(false);
const bookingEditId = ref('');

const pageRef = useTemplateRef<QPage>('pageRef');
const laneRef = useTemplateRef<HTMLElement>('laneRef');
const tripBarRef = useTemplateRef<InstanceType<typeof AppControlPanelTripBar>>('tripBarRef');

const visibleTripKey = computed(() => visibleTripCards.value.map((card) => String(card.trip.id)).join());

// The order matters: the cards go back in place, then a lost focus moves, then a new day scrolls.
const { visibleSectionIds, measure, measureAfterScroll, scrollToTrip, openOnTrip, goToTrip } =
    useControlPanelTripLane(() => laneRef.value, visibleTripKey);

const { restoreAfterDialog } = useControlPanelFocus(
    () => (pageRef.value?.$el as HTMLElement | undefined) ?? null,
    [
        visibleTripCards,
        nowMs,
        walkInDialogOpen,
        checkInDialogOpen,
        releaseDialogOpen,
        bookingEditDialogOpen,
        departModalOpen,
    ],
);

/** Today opens on the trip to work on, another day on its first trip. */
const openingTripId = computed((): string | null => {
    if (!isReady.value) {
        return null;
    }
    return selectedDateYmd.value === todayYmd.value
        ? controlPanelOpeningTripId(visibleTripCards.value, nowMs.value)
        : (visibleTripCards.value.map((card) => String(card.trip.id))[0] ?? null);
});

useOpeningScroll(
    computed(() => `${programId.value}:${selectedDateYmd.value}`),
    openingTripId,
    openOnTrip,
);

/** On today already, the button brings back to the trip to work on. */
function showToday(): void {
    if (selectedDateYmd.value === todayYmd.value && openingTripId.value != null) {
        scrollToTrip(openingTripId.value, preferredScrollBehavior());
    }
    goToToday();
}

/** The cards in view stay in place, so the bar is what shows the added trips. */
watch(showFinishedTrips, () => tripBarRef.value?.centerVisibleTrips(), { flush: 'post' });

function openReleaseSeatsDialog(card: ControlPanelTripCardModel): void {
    releaseTickets.value = card.pendingBookingGroups.flatMap((group) => group.tickets);
    releaseDialogOpen.value = true;
}

function openBookingModal(bookingId: string): void {
    bookingEditId.value = String(bookingId).trim();
    bookingEditDialogOpen.value = true;
}

const walkInTicketConstraints = computed(() =>
    parseTripTicketConstraints(walkInCard.value?.trip.ticket_setup),
);

const walkInTripCapacity = computed((): number | null => {
    const cap = walkInCard.value?.trip.capacity;
    if (cap == null || !Number.isFinite(Number(cap))) {
        return null;
    }
    return Number(cap);
});

/** For the notice of a departure or an arrival. Once undone, an arrived trip is back among the cards. */
function undoOf(card: ControlPanelTripCardModel): VoyageUndoInput {
    const tripId = String(card.trip.id);
    return {
        caption: tripNames.value[tripId]?.name ?? "",
        showTrip: () => void nextTick(() => goToTrip(tripId)),
    };
}

function openDepartModal(card: ControlPanelTripCardModel): void {
    departCard.value = card;
    departModalOpen.value = true;
}

async function onConfirmDepart(payload: {
    boatIds: string[];
    guideIds: string[];
}): Promise<void> {
    const card = departCard.value;
    if (card == null || departSubmitting.value) {
        return;
    }
    const isConfirmed = await conflictDialog.value?.confirmDeparture({
        tripId: String(card.trip.id),
        voyageId: card.voyage?.id ?? null,
        ...payload,
    });
    if (!isConfirmed) {
        return;
    }
    departSubmitting.value = true;
    try {
        const isStarted = await startDeparture({
            trip: card.trip,
            existingVoyage: card.voyage,
            boatIds: payload.boatIds,
            guideIds: payload.guideIds,
            undo: undoOf(card),
        });
        if (isStarted) {
            departModalOpen.value = false;
        }
    } finally {
        departSubmitting.value = false;
    }
}

function confirmArrive(card: ControlPanelTripCardModel): void {
    const voyageId = card.voyage?.id != null ? String(card.voyage.id) : "";
    if (voyageId.length === 0) {
        return;
    }
    confirm({
        title: t("programsControl.arriveConfirmTitle"),
        message: t("programsControl.arriveConfirmMessage"),
        okLabel: t("programsControl.arriveConfirmButton"),
        cancelLabel: t("programsControl.notArrived"),
        isDestructive: false,
        onOk: () => void markArrival(voyageId, undoOf(card)),
    });
}

function confirmRevertDepart(card: ControlPanelTripCardModel): void {
    const { voyage } = card;
    if (voyage == null) {
        return;
    }
    confirmRevertDeparture({
        departure: tripNames.value[String(card.trip.id)]?.name,
        onOk: () => revertDeparture(voyage.id),
    });
}

function confirmCancel(card: ControlPanelTripCardModel): void {
    confirmCancelTrip({
        trip: card.trip,
        voyage: card.voyage,
        timezone: programTimezone.value,
        onOk: (reason) =>
            cancelTrip({
                trip: card.trip,
                existingVoyage: card.voyage,
                timezone: programTimezone.value,
                reason,
            }),
    });
}

function confirmUncancel(card: ControlPanelTripCardModel): void {
    const { trip, voyage } = card;
    if (voyage == null) {
        return;
    }
    confirmUncancelTrip({
        trip,
        voyage,
        timezone: programTimezone.value,
        onOk: () =>
            uncancelTrip({ trip, voyageId: voyage.id, timezone: programTimezone.value }),
    });
}

function openWalkInModal(card: ControlPanelTripCardModel): void {
    walkInTripId.value = String(card.trip.id);
    walkInDialogOpen.value = true;
}

async function onConfirmWalkIn(payload: WalkInBookingConfirmPayload): Promise<void> {
    const card = walkInCard.value;
    if (card == null) {
        return;
    }

    if (isControlPanelTripFinished(card.voyage)) {
        $q.notify({ type: "negative", message: t("programsControl.departureFinished") });
        return;
    }

    const result = await addWalkInBooking({
        trip: card.trip,
        programId: programId.value,
        ticketQuantities: payload.ticketQuantities,
        contactName: payload.contactName,
        contactEmail: payload.contactEmail,
        contactPhone: payload.contactPhone,
        country: payload.country,
        customFieldMap: payload.customFieldMap,
    });

    if (result == null || card.voyage == null) {
        return;
    }

    void checkInBooking({
        card,
        bookingId: result.bookingId,
        tickets: result.tickets,
    });
}

function onCheckInBooking(
    card: ControlPanelTripCardModel,
    bookingId: string,
    tickets: ControlPanelBookingTicketRow[],
): void {
    checkInTripId.value = String(card.trip.id);
    checkInTickets.value = tickets;
    if (tickets.length > 1) {
        checkInDialogOpen.value = true;
        return;
    }

    const otherDayYmd = otherDayOf(card.trip);
    if (tickets.length === 1 && otherDayYmd !== null && otherDayYmd !== confirmedOtherDayYmd.value) {
        const [{ id, name }] = tickets;
        confirmOtherDay({
            trip: card.trip,
            guestName: name,
            hint: t("programsControl.otherDayAskedOnce"),
            onOk: () => onConfirmCheckIn([id]),
        });
        return;
    }

    void checkInBooking({ card, bookingId, tickets });
}

function onConfirmCheckIn(ticketIds: string[]): void {
    const card = checkInCard.value;
    const tickets = checkInTickets.value.filter((ticket) => ticketIds.includes(ticket.id));
    if (card == null || tickets.length === 0) {
        return;
    }
    confirmedOtherDayYmd.value = otherDayOf(card.trip);
    void checkInBooking({ card, bookingId: tickets[0].booking_id, tickets });
}
</script>
