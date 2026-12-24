<template>
    <q-page ref="pageRef" class="p-4 column overflow-x-hidden" style="overflow-y: auto">
        <AppPageHeader :title="t('programsControl.title')" class="mb-2 shrink-0" />

        <AppControlPanelDayToolbar v-model:selected-date-ymd="selectedDateYmd" class="shrink-0"
            v-model:show-finished-trips="showFinishedTrips" :stats="dayStats" :trip-date-ymds="tripDateYmds"
            :program-start-date-ymd="programDateBounds.startYmd" :program-end-date-ymd="programDateBounds.endYmd"
            @prev-day="shiftSelectedDay(-1)" @next-day="shiftSelectedDay(1)" @go-today="goToToday" />

        <AppProgramTimezoneNotice :timezone="programTimezone" class="shrink-0" />

        <p v-if="visibleTripCards.length === 0" class="text-body1 text-grey-9" tabindex="-1" data-focus-anchor>
            {{ emptyDayMessage }}
        </p>

        <div v-else class="control-panel-trip-lane min-w-0 w-full overflow-x-auto snap-x snap-mandatory">
            <div class="flex no-wrap items-start w-max">
                <AppControlPanelTripCard v-for="item in visibleTripCards" :key="String(item.trip.id)" :card="item"
                    :names="tripNames[String(item.trip.id)]"
                    :program-timezone="programTimezone" :boat-names-by-id="boatNamesById"
                    :guide-names-by-id="guideNamesById" :ticket-type-titles-by-id="ticketTypeTitlesById"
                    :now-ms="nowMs" @open-depart="openDepartModal(item)"
                    @arrive="confirmArrive(item)" @cancel="confirmCancel(item)" @uncancel="confirmUncancel(item)" @open-walk-in="openWalkInModal(item)"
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
            :booked-count="walkInOccupiedCount"
            :trip-capacity="walkInTripCapacity" @confirm="onConfirmWalkIn" @hide="restoreAfterDialog" />

        <AppControlBookingEditDialog v-model:open="bookingEditDialogOpen" :booking-id="bookingEditId"
            @hide="restoreAfterDialog" />

        <AppControlPanelTicketSelectDialog v-model:open="checkInDialogOpen" :tickets="checkInTickets"
            :title="t('programsControl.checkInWhoIsHere')"
            :confirm-label="(count) => t('programsControl.checkInCount', { count })"
            :ticket-type-titles-by-id="ticketTypeTitlesById" @confirm="onConfirmCheckIn"
            @hide="restoreAfterDialog" />

        <AppControlPanelTicketSelectDialog v-model:open="releaseDialogOpen" :tickets="releaseTickets"
            :title="t('programsControl.releaseSeatsTitle')" :message="t('programsControl.releaseSeatsMessage')"
            :confirm-label="(count) => t('programsControl.releaseSeats', { count })"
            :ticket-type-titles-by-id="ticketTypeTitlesById" @confirm="releaseSeats"
            @hide="restoreAfterDialog" />

        <AppControlPanelStartVoyageModal v-model:open="departModalOpen" :boat-options="boatOptions"
            :guide-options="guideOptions" :initial-boat-ids="departCard?.initialBoatIds ?? []"
            :initial-guide-ids="departCard?.initialGuideIds ?? []"
            :boarded-count="departCounts.boarded" :booked-count="departCounts.expected"
            :submitting="departSubmitting" @confirm="onConfirmDepart" @hide="restoreAfterDialog" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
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
import { useControlPanelVoyageOps } from "../composables/useControlPanelVoyageOps";
import { useControlPanelWalkInBooking } from "../composables/useControlPanelWalkInBooking";
import { useControlPanelCheckIn } from "../composables/useControlPanelCheckIn";
import { useControlPanelUndoCheckIn } from "../composables/useControlPanelUndoCheckIn";
import { useControlPanelSeatRelease } from "../composables/useControlPanelSeatRelease";
import { useCurrentTime } from "../composables/useCurrentTime";
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppControlPanelDayToolbar from "../components/control-panel/AppControlPanelDayToolbar.vue";
import AppProgramTimezoneNotice from "../components/molecules/AppProgramTimezoneNotice.vue";
import AppControlPanelTripCard from "../components/control-panel/AppControlPanelTripCard.vue";
import AppControlPanelStartVoyageModal from "../components/control-panel/AppControlPanelStartVoyageModal.vue";
import AppControlPanelTicketSelectDialog from "../components/control-panel/AppControlPanelTicketSelectDialog.vue";
import AppControlPanelWalkInBookingDialog from "../components/control-panel/AppControlPanelWalkInBookingDialog.vue";
import AppControlBookingEditDialog from "../components/control-panel/AppControlBookingEditDialog.vue";
import type { ControlPanelSelectOption } from "../components/control-panel/AppControlPanelStartVoyageModal.vue";
import type { WalkInBookingConfirmPayload } from "../components/control-panel/AppControlPanelWalkInBookingDialog.vue";
import type { BookingTicketTypeOption } from "../models/public-booking/public-booking.types";
import { formatTicketTypePrice as formatTicketTypePriceUtil } from "../utilities/ticket-type-display";
import type { ControlPanelBookingTicketRow } from "../utilities/control-panel-manifest";
import {
    computeControlPanelDayStatsFromCards,
    controlPanelCardOccupiedCount,
    controlPanelDepartureCounts,
    controlPanelTripNames,
    isControlPanelTripFinished,
} from "../utilities/control-panel-day-board";

const { t, locale } = useI18n();
const route = useRoute();
const $q = useQuasar();
const { confirm } = useConfirmDialog();
const powersync = getAppPowerSyncContext();

usePageLayout({ documentTitleKey: "programsControl.title" });

const programId = computed(() => String(route.params.programId ?? "").trim());
const nowMs = useCurrentTime();

const {
    selectedDateYmd,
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

const visibleTripCards = computed(() => {
    if (showFinishedTrips.value) {
        return tripCards.value;
    }
    return tripCards.value.filter((card) => !isControlPanelTripFinished(card.voyage));
});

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

const { startDeparture, markArrival, removePassenger, cancelTrip, uncancelTrip } = useControlPanelVoyageOps();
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
            label: `${String(b.name ?? "")}${cap}`,
        };
    });
});

const guideOptions = computed((): ControlPanelSelectOption[] => {
    return ((guidesRaw.value ?? []) as Record<string, unknown>[]).map((g) => ({
        value: String(g.id),
        label: String(g.name ?? ""),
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
    }));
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

const walkInDialogOpen = ref(false);
const walkInTripId = ref("");

/** Follows the live card: seats can be taken by another device while the form is being filled. */
const walkInCard = computed(() => findTripCard(walkInTripId.value));

const walkInOccupiedCount = computed((): number =>
    walkInCard.value == null ? 0 : controlPanelCardOccupiedCount(walkInCard.value),
);

const checkInDialogOpen = ref(false);
const checkInTripId = ref("");
const checkInTickets = ref<ControlPanelBookingTicketRow[]>([]);

const releaseDialogOpen = ref(false);
const releaseTickets = ref<ControlPanelBookingTicketRow[]>([]);

const bookingEditDialogOpen = ref(false);
const bookingEditId = ref('');

const pageRef = useTemplateRef<QPage>('pageRef');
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

function openReleaseSeatsDialog(card: ControlPanelTripCardModel): void {
    releaseTickets.value = card.pendingBookingGroups.flatMap((group) => group.tickets);
    releaseDialogOpen.value = true;
}

function openBookingModal(bookingId: string): void {
    bookingEditId.value = String(bookingId).trim();
    bookingEditDialogOpen.value = true;
}

const walkInTripCapacity = computed((): number | null => {
    const cap = walkInCard.value?.trip.capacity;
    if (cap == null || !Number.isFinite(Number(cap))) {
        return null;
    }
    return Number(cap);
});

function openDepartModal(card: ControlPanelTripCardModel): void {
    departCard.value = card;
    departModalOpen.value = true;
}

async function onConfirmDepart(payload: {
    boatIds: string[];
    guideIds: string[];
}): Promise<void> {
    const card = departCard.value;
    if (card == null) {
        return;
    }
    departSubmitting.value = true;
    try {
        await startDeparture({
            trip: card.trip,
            existingVoyage: card.voyage,
            boatIds: payload.boatIds,
            guideIds: payload.guideIds,
            existingVoyageBoatPivotIds: card.voyageBoatPivotIds,
            existingVoyageGuidePivotIds: card.voyageGuidePivotIds,
        });
        departModalOpen.value = false;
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
        onOk: () => markArrival(voyageId),
    });
}

function confirmCancel(card: ControlPanelTripCardModel): void {
    confirm({
        title: t("programsControl.cancelTripConfirmTitle"),
        message: t("programsControl.cancelTripConfirmMessage"),
        onOk: () =>
            cancelTrip({
                trip: card.trip,
                existingVoyage: card.voyage,
            }),
    });
}

function confirmUncancel(card: ControlPanelTripCardModel): void {
    if (card.voyage == null) {
        return;
    }
    confirm({
        title: t("programsControl.uncancelTripConfirmTitle"),
        message: t("programsControl.uncancelTripConfirmMessage"),
        onOk: () =>
            uncancelTrip({
                trip: card.trip,
                existingVoyage: card.voyage,
            }),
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
    if (tickets.length > 1) {
        checkInTripId.value = String(card.trip.id);
        checkInTickets.value = tickets;
        checkInDialogOpen.value = true;
        return;
    }

    void checkInBooking({ card, bookingId, tickets });
}

function onConfirmCheckIn(ticketIds: string[]): void {
    const card = findTripCard(checkInTripId.value);
    const tickets = checkInTickets.value.filter((ticket) => ticketIds.includes(ticket.id));
    if (card == null || tickets.length === 0) {
        return;
    }
    void checkInBooking({ card, bookingId: tickets[0].booking_id, tickets });
}
</script>
