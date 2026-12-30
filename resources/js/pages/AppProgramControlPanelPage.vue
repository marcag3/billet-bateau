<template>
    <q-page ref="pageRef" class="p-4 column overflow-x-clip">
        <AppPageHeader :title="t('programsControl.title')" class="mb-2 shrink-0" />

        <AppControlPanelDayToolbar v-model:selected-date-ymd="selectedDateYmd" class="shrink-0"
            v-model:show-finished-trips="showFinishedTrips" :stats="dayStats" :trip-date-ymds="tripDateYmds"
            :finished-trip-count="finishedTripCount"
            :program-start-date-ymd="programDateBounds.startYmd" :program-end-date-ymd="programDateBounds.endYmd"
            @prev-day="shiftSelectedDay(-1)" @next-day="shiftSelectedDay(1)" @go-today="showToday" />

        <AppProgramTimezoneNotice :timezone="programTimezone" class="shrink-0" />

        <!-- `AppFailedListsNotice` says above what to do. -->
        <p v-if="areTripCardsMissing" class="text-body1 text-grey-9" tabindex="-1" data-focus-anchor>
            {{ t('programsControl.tripsNotLoaded') }}
        </p>
        <template v-else-if="tripCards !== null && visibleTripCards.length === 0">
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
                    @remove-booking="cancelWalkInBooking"
                    @remove-passenger="(passenger) => manifest.remove({ passenger })"
                    @check-in-booking="(bookingId, tickets) => onCheckInBooking(item, bookingId, tickets)"
                    @release-seats="openReleaseSeatsDialog(item)"
                    @open-booking="openBookingModal" />
            </div>
        </div>

        <!-- It opens once the ticket types are loaded: it chooses the first tickets then. Without them, it says why. -->
        <AppControlPanelWalkInBookingDialog :open="walkInDialogOpen && (ticketTypeOptions !== null || areTicketTypesMissing)"
            :ticket-type-options="rowsSoFar(ticketTypeOptions)" @update:open="walkInDialogOpen = $event"
            :format-ticket-type-price="formatTicketTypePrice" :booking-questions="bookingQuestions"
            :departure="walkInDeparture" :unavailable-reason="walkInUnavailableReason"
            :other-day-notice="otherDayNotice(walkInCard?.trip)"
            :seats="walkInCard?.seats ?? null" :ticket-constraints="walkInTicketConstraints"
            :suggest-guests="suggestGuests" @confirm="onConfirmWalkIn" />

        <AppControlBookingEditDialog v-model:open="bookingEditDialogOpen" :booking-id="bookingEditId" />

        <AppControlPanelTicketSelectDialog v-model:open="checkInDialogOpen" :tickets="checkInTickets"
            :blocked-labels="checkInBlockedLabels"
            :title="t('programsControl.checkInWhoIsHere')" :notice="otherDayNotice(checkInCard?.trip)"
            :confirm-label="(count) => t('programsControl.checkInCount', { count })" :cancel-label="t('common.cancel')"
            :ticket-type-titles-by-id="ticketTypeTitlesById" @confirm="onConfirmCheckIn" />

        <AppControlPanelTicketSelectDialog v-model:open="releaseDialogOpen" :tickets="releaseTickets"
            :title="t('programsControl.releaseSeatsTitle')" :message="t('programsControl.releaseSeatsMessage')"
            :confirm-label="(count) => t('programsControl.releaseSeats', { count })"
            :cancel-label="t('programsControl.keepSeats')"
            :ticket-type-titles-by-id="ticketTypeTitlesById" @confirm="onConfirmReleaseSeats" />

        <AppControlPanelStartVoyageModal v-model:open="departModalOpen" :boat-options="boatOptions"
            :guide-options="guideOptions" :initial-boat-ids="plannedCrew.boatIds"
            :initial-guide-ids="plannedCrew.guideIds"
            :departure-times="departTimes" :boarded-count="departCounts.boarded" :booked-count="departCounts.expected"
            :submitting="departSubmitting" :is-loading="voyagesOnWater === null" @confirm="onConfirmDepart" />

        <AppOnWaterConflictDialog v-if="voyagesOnWater" ref="conflictDialog" :voyages-on-water="voyagesOnWater" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import type { QPage } from "quasar";
import { usePageLayout } from "../composables/usePageLayout";
import {
    useControlPanelDayBoard,
    type ControlPanelTripCardModel,
} from "../composables/useControlPanelDayBoard";
import { useControlPanelTripLane } from "../composables/useControlPanelTripLane";
import { useOpeningScroll } from "../composables/useOpeningScroll";
import { useBookingAdminCrud } from "../composables/useBookingAdminCrud";
import { useControlVoyageAdminOps, type VoyageUndoInput } from "../composables/useControlVoyageAdminOps";
import { useManifest } from "../composables/useManifest";
import { useCurrentTime } from "../composables/useCurrentTime";
import { useCheckInDialog } from "../composables/useCheckInDialog";
import { useCancellationDialogs } from "../composables/useCancellationDialogs";
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { useGuestSuggestions } from "../composables/useGuestSuggestions";
import { useOnWaterVoyages } from "../composables/useOnWaterVoyages";
import { useOtherDayBoarding } from "../composables/useOtherDayBoarding";
import { useProgramBoats } from "../composables/useProgramBoats";
import { useProgramGuides } from "../composables/useProgramGuides";
import { useProgramTicketTypes } from "../composables/useProgramTicketTypes";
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
import type { SelectOption } from "../composables/useSelectChoices";
import type { WalkInBookingConfirmPayload } from "../components/control-panel/AppControlPanelWalkInBookingDialog.vue";
import type { BookingTicketTypeOption } from "../models/public-booking/public-booking.types";
import { hasFailedList } from "../powersync/given-up-lists";
import { rowsSoFar } from "../powersync/live-query-casts";
import { parseTripTicketConstraints } from "../utilities/trip-ticket-constraints";
import { formatTicketTypePrice as formatTicketTypePriceUtil } from "../utilities/ticket-type-display";
import { formatSpokenTime, formatYmd } from "../utilities/program-timezone-datetime";
import { preferredScrollBehavior } from "../utilities/scroll-behavior";
import type { ControlPanelBookingTicketRow } from "../utilities/control-panel-manifest";
import { isTripFinished, voyageActionBlock } from "../utilities/trip-voyage";
import {
    computeControlPanelDayStatsFromCards,
    controlPanelDepartureCounts,
    controlPanelOpeningTripId,
    controlPanelTripNames,
    type ControlPanelTripNames,
    nextTripDateYmd,
    plannedDepartureTimes,
} from "../utilities/control-panel-day-board";

const { t, locale } = useI18n();
const route = useRoute();
const { confirm } = useConfirmDialog();
const { confirmCancelTrip, confirmUncancelTrip, confirmRevertDeparture } = useCancellationDialogs();

usePageLayout({ documentTitleKey: "programsControl.title" });

const programId = computed(() => String(route.params.programId ?? "").trim());
const nowMs = useCurrentTime();

const {
    selectedDateYmd,
    todayYmd,
    showFinishedTrips,
    tripCards,
    areTripCardsMissing,
    followTripCard,
    loadCard,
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

/** None while `tripCards` load. */
const visibleTripCards = computed(() =>
    rowsSoFar(tripCards.value).filter((card) => showFinishedTrips.value || !isTripFinished(card.voyage)),
);

const finishedTripCount = computed(
    () => tripCards.value && tripCards.value.filter((card) => isTripFinished(card.voyage)).length,
);

const tripNames = computed(() =>
    controlPanelTripNames(
        rowsSoFar(tripCards.value).map((card) => card.trip),
        programTimezone.value,
        String(locale.value),
    ),
);

/**
 * For a dialog, which may hold a trip of another day than the one shown. The names of the day come first: they tell
 * apart the trips that leave at the same time.
 */
function namesOf({ trip }: ControlPanelTripCardModel): ControlPanelTripNames {
    const id = String(trip.id);

    return tripNames.value[id] ?? controlPanelTripNames([trip], programTimezone.value, String(locale.value))[id];
}

const dayStats = computed(() =>
    tripCards.value && computeControlPanelDayStatsFromCards(tripCards.value, selectedDateYmd.value),
);

const emptyDayMessage = computed((): string => {
    return t(finishedTripCount.value ? "programsControl.allTripsFinishedHidden" : "programsControl.emptyDay");
});

const nextTripDay = computed((): { ymd: string; label: string } | null => {
    const ymd = tripDateYmds.value && nextTripDateYmd(tripDateYmds.value, selectedDateYmd.value);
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

const { startDeparture, markArrival, revertDeparture, cancelTrip, uncancelTrip } =
    useControlVoyageAdminOps();
const { cancelWalkInBooking } = useBookingAdminCrud();
const manifest = useManifest();

const { data: boatsRaw } = useProgramBoats(programId);

const { data: guidesRaw } = useProgramGuides(programId);

const { data: ticketTypesRaw } = useProgramTicketTypes(programId);

const boatOptions = computed((): SelectOption[] | null => {
    return boatsRaw.value && boatsRaw.value.map((b) => {
        const cap = b.capacity != null ? ` · ${t("seats.capacity", { cap: Number(b.capacity) })}` : "";
        return {
            value: String(b.id),
            label: `${String(b.name ?? "")}${onWaterMark(String(b.id))}${cap}`,
            isRetired: b.retired_at != null,
        };
    });
});

const guideOptions = computed((): SelectOption[] | null => {
    return guidesRaw.value && guidesRaw.value.map((g) => ({
        value: String(g.id),
        label: `${String(g.name ?? "")}${onWaterMark(String(g.id))}`,
        isRetired: g.retired_at != null,
    }));
});

/** The names of the boats or of the guides, by id. */
function crewNames(rows: { id: string; name: string | null; retired_at: string | null }[]): Record<string, string> {
    return Object.fromEntries(
        rows.map(({ id, name, retired_at }) => {
            const label = name?.trim() || "—";
            return [id, retired_at == null ? label : t("retirement.name", { name: label })];
        }),
    );
}

const boatNamesById = computed(() => hasFailedList("boats", "voyage_boat") ? null : crewNames(rowsSoFar(boatsRaw.value)));
const guideNamesById = computed(() => hasFailedList("guides", "voyage_guide") ? null : crewNames(rowsSoFar(guidesRaw.value)));

const ticketTypeOptions = computed((): BookingTicketTypeOption[] | null => {
    return ticketTypesRaw.value && ticketTypesRaw.value.map((tt) => ({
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
    Object.fromEntries(rowsSoFar(ticketTypeOptions.value).map((option) => [option.id, option.title])),
);

function formatTicketTypePrice(tt: BookingTicketTypeOption): string {
    return formatTicketTypePriceUtil(tt, String(locale.value), t);
}

const departModalOpen = ref(false);
const departSubmitting = ref(false);
const departTripId = ref("");
const departCard = shallowRef<ControlPanelTripCardModel | null>(null);
/** Null when they could not load. */
const plannedCrew = shallowRef<{ boatIds: string[] | null; guideIds: string[] | null }>({ boatIds: null, guideIds: null });

function showDeparture(card: ControlPanelTripCardModel): void {
    departCard.value = card;
    plannedCrew.value = {
        boatIds: hasFailedList("voyage_boat") ? null : card.initialBoatIds,
        guideIds: hasFailedList("voyage_guide") ? null : card.initialGuideIds,
    };
}

/** Another device can change the plan while the dialog is open. The last card stays while the data reloads. */
const { card: liveDepartCard } = followTripCard(departTripId);
watch(liveDepartCard, (card) => {
    if (card !== null) {
        showDeparture(card);
    }
});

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

/** They could not load, and will not: nothing can be sold. */
const areTicketTypesMissing = computed(() => ticketTypeOptions.value === null && hasFailedList("ticket_types"));

const { loadGuests, suggestGuests } = useGuestSuggestions(programId, programTimezone);
const walkInDialogOpen = ref(false);
const walkInTripId = ref("");

/** Follows the live card: seats can be taken by another device while the form is being filled. */
const { card: walkInCard, isReady: isWalkInCardReady } = followTripCard(walkInTripId);

const walkInDeparture = computed(() => walkInCard.value === null ? "" : namesOf(walkInCard.value).departure);

/** The trip can leave, arrive or be cancelled on another device while the form is being filled. */
const walkInUnavailableReason = computed((): string => {
    if (areTicketTypesMissing.value) {
        return t("sync.listsFailed.title");
    }
    if (!isWalkInCardReady.value) {
        return "";
    }
    if (walkInCard.value == null) {
        return t("programsControl.walkInTripGone");
    }
    const block = voyageActionBlock(walkInCard.value.voyage, "addBooking");
    return block === null ? "" : t(block);
});

const {
    isOpen: checkInDialogOpen,
    tripId: checkInTripId,
    tickets: checkInTickets,
    card: checkInCard,
    blockedLabels: checkInBlockedLabels,
    listTickets,
    chosenTickets,
} = useCheckInDialog((tripId) => followTripCard(tripId).card);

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
const releaseTripId = ref("");

const bookingEditDialogOpen = ref(false);
const bookingEditId = ref('');

const pageRef = useTemplateRef<QPage>('pageRef');
const laneRef = useTemplateRef<HTMLElement>('laneRef');
const tripBarRef = useTemplateRef<InstanceType<typeof AppControlPanelTripBar>>('tripBarRef');

const visibleTripKey = computed(() => visibleTripCards.value.map((card) => String(card.trip.id)).join());

// The order matters: the cards go back in place, then a new day scrolls.
const { visibleSectionIds, measure, measureAfterScroll, scrollToTrip, openOnTrip, goToTrip } =
    useControlPanelTripLane(() => laneRef.value, visibleTripKey);

/** Today opens on the trip to work on, another day on its first trip. */
const openingTripId = computed((): string | null => {
    if (tripCards.value === null) {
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
    releaseTickets.value = card.pendingTickets;
    releaseTripId.value = String(card.trip.id);
    releaseDialogOpen.value = true;
}

function onConfirmReleaseSeats(ticketIds: string[]): Promise<boolean> {
    const tripId = releaseTripId.value;
    return manifest.releaseSeats({ currentCard: () => loadCard(tripId), ticketIds });
}

function openBookingModal(bookingId: string): void {
    bookingEditId.value = String(bookingId).trim();
    bookingEditDialogOpen.value = true;
}

const walkInTicketConstraints = computed(() =>
    parseTripTicketConstraints(walkInCard.value?.trip.ticket_setup),
);

/** For the notice of a departure or an arrival. Once undone, an arrived trip is back among the cards. */
function undoOf(card: ControlPanelTripCardModel): VoyageUndoInput {
    const tripId = String(card.trip.id);
    return {
        caption: namesOf(card).name,
        showTrip: () => void nextTick(() => goToTrip(tripId)),
    };
}

function openDepartModal(card: ControlPanelTripCardModel): void {
    departTripId.value = String(card.trip.id);
    showDeparture(card);
    departModalOpen.value = true;
}

async function onConfirmDepart(payload: {
    boatIds: string[] | null;
    guideIds: string[] | null;
}): Promise<void> {
    const card = departCard.value;
    if (card == null || departSubmitting.value) {
        return;
    }
    const isConfirmed = await conflictDialog.value?.confirmDeparture({
        tripId: String(card.trip.id),
        voyageId: card.voyage?.id ?? null,
        boatIds: payload.boatIds ?? plannedCrew.value.boatIds ?? [],
        guideIds: payload.guideIds ?? plannedCrew.value.guideIds ?? [],
    });
    if (!isConfirmed) {
        return;
    }
    departSubmitting.value = true;
    try {
        const isStarted = await startDeparture({
            trip: card.trip,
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
        onOk: () => markArrival(voyageId, undoOf(card)),
    });
}

function confirmRevertDepart(card: ControlPanelTripCardModel): void {
    const { voyage } = card;
    if (voyage == null) {
        return;
    }
    confirmRevertDeparture({
        departure: namesOf(card).name,
        onOk: () => revertDeparture(voyage.id),
    });
}

function confirmCancel(card: ControlPanelTripCardModel): void {
    void confirmCancelTrip({
        currentTrip: () => loadCard(String(card.trip.id)),
        timezone: programTimezone.value,
        onOk: (reason) =>
            cancelTrip({
                trip: card.trip,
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
    void confirmUncancelTrip({
        currentTrip: () => loadCard(String(trip.id)),
        timezone: programTimezone.value,
        onOk: () =>
            uncancelTrip({ trip, voyageId: voyage.id, timezone: programTimezone.value }),
    });
}

function openWalkInModal(card: ControlPanelTripCardModel): void {
    walkInTripId.value = String(card.trip.id);
    walkInDialogOpen.value = true;
    void loadGuests();
}

function onConfirmWalkIn(payload: WalkInBookingConfirmPayload): Promise<boolean> {
    const tripId = walkInTripId.value;
    if (payload.boards) {
        // The dialog showed the date: the next guest boards without the question.
        confirmedOtherDayYmd.value = otherDayOf(walkInCard.value?.trip);
    }
    return manifest.sellWalkIn({ currentCard: () => loadCard(tripId), programId: programId.value, ...payload });
}

function onCheckInBooking(
    card: ControlPanelTripCardModel,
    bookingId: string,
    tickets: ControlPanelBookingTicketRow[],
): void {
    listTickets(card, tickets);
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

    void manifest.board({ currentCard: () => loadCard(String(card.trip.id)), bookingId, tickets });
}

async function onConfirmCheckIn(ticketIds: string[]): Promise<boolean> {
    const tripId = checkInTripId.value;
    const tickets = chosenTickets(ticketIds);
    if (tickets.length === 0) {
        return false;
    }
    confirmedOtherDayYmd.value = otherDayOf(checkInCard.value?.trip);
    return manifest.board({ currentCard: () => loadCard(tripId), bookingId: tickets[0].booking_id, tickets });
}
</script>
