<template>
    <div class="relative snap-start shrink-0 overflow-hidden flex flex-col"
        :style="tripCardSizeStyle">
        <div class="shrink-0 mt-10 w-full min-w-0 px-14">
            <div class="text-center min-w-0">
                <div class="text-h6">{{ departureTimeLabel }}</div>
                <div class="text-h6">{{ passengerCount }}/{{ totalSeatsLabel }}</div>
                <div v-if="absentCount > 0" class="text-body2 text-negative">
                    {{ t('programsControl.absentCount', { count: absentCount }) }}
                </div>
                <div class="text-h6" :style="tripDisplayStatusStyle">
                    {{ tripDisplayStatusLabel }}
                </div>
                <div class="text-body2 ellipsis block max-w-full mx-auto" :title="productTitle">
                    {{ productTitle }}
                </div>
            </div>
        </div>

        <q-card-actions v-if="!manifestReadOnly" class="shrink-0 mx-22">
            <q-btn v-if="showDepart" class="col" color="primary" no-caps :label="t('programsControl.depart')"
                @click="emit('open-depart')" />
            <q-btn v-if="showArrive" class="col" color="secondary" no-caps :label="t('programsControl.arrive')"
                @click="emit('arrive')" />
        </q-card-actions>

        <div v-if="showReleaseSeats" class="shrink-0 mx-22 mb-2">
            <q-btn class="full-width" outline dense no-caps color="warning" text-color="orange-10"
                :label="t('programsControl.releaseSeats', { count: pendingTickets.length })"
                @click="emit('release-seats')" />
        </div>

        <div class="col relative-position min-h-0 mx-10  mb-16">
            <q-scroll-area class="fit">
                <q-list separator>
                    <q-item v-for="item in manifestSlots" :key="item.key">
                        <q-item-section v-if="item.kind !== 'empty'">
                            <div class="row items-center no-wrap w-full ">
                                <q-icon v-if="item.kind === 'passenger'" name="check" color="positive" size="xs" />
                                <q-icon v-else-if="item.kind === 'absent'" name="person_off" color="negative" size="xs"
                                    :aria-label="t('programsControl.absent')" />
                                <q-icon v-else-if="item.kind === 'released'" name="event_seat" color="grey-7" size="xs"
                                    :aria-label="t('programsControl.seatReleased')" />
                                <q-icon v-else-if="item.tickets.some((ticket) => ticket.awaiting_confirmation)"
                                    name="mark_email_unread" color="orange-10" size="xs" role="img"
                                    :title="t('programsControl.awaitingConfirmation')"
                                    :aria-label="t('programsControl.awaitingConfirmation')" />
                                <q-icon v-else-if="item.tickets.some((ticket) => ticket.attendance_confirmed)"
                                    name="thumb_up" color="primary" size="xs" role="img"
                                    :title="t('programsControl.attendanceConfirmed')"
                                    :aria-label="t('programsControl.attendanceConfirmed')" />
                                <div
                                    class="col text-body1"
                                    :class="{
                                        'cursor-pointer text-primary': manifestItemBookingId(item) != null,
                                        'text-strike': item.kind === 'absent' || item.kind === 'released',
                                    }"
                                    @click="onBookingNameClick(item)"
                                >
                                    {{ item.name }}
                                </div>
                                <div v-if="manifestItemCanCheckIn(item)" class="col-auto">
                                    <q-btn flat dense round color="primary" icon="how_to_reg" size="sm"
                                        :aria-label="t(item.kind === 'released' ? 'programsControl.readmit' : 'programsControl.checkIn')"
                                        @click="emit('check-in-booking', item.bookingId, item.tickets)" />
                                </div>
                                <div v-if="canRemoveManifestItem(item)" class="col-auto">
                                    <q-btn flat dense round color="negative" icon="person_remove" size="sm"
                                        :aria-label="removeManifestAriaLabel(item)"
                                        @click="onRemoveManifestItem(item)" />
                                </div>
                            </div>
                        </q-item-section>
                        <q-item-section v-else :class="{ 'cursor-pointer': canAddWalkIn }"
                            class="h-8 border-2 border-dashed border-black/24" @click="onEmptySlotClick">
                            <div class="row items-center justify-center w-full">
                                <q-btn v-if="canAddWalkIn" flat round color="primary" icon="add" size="sm"
                                    :aria-label="t('programsControl.addWalkIn')" @click.stop="emit('open-walk-in')" />
                            </div>
                        </q-item-section>
                    </q-item>
                </q-list>
            </q-scroll-area>
        </div>

        <div v-if="showDepartedAssignment || showCancel || showUncancel" class="shrink-0 mx-10 mb-8 text-center min-w-0">
            <template v-if="showDepartedAssignment">
                <div class="text-body2 ellipsis block max-w-full" :title="departedGuideLabel">
                    {{ departedGuideLabel }}
                </div>
                <div class="text-body2 ellipsis block max-w-full" :title="departedBoatLabel">
                    {{ departedBoatLabel }}
                </div>
            </template>
            <q-btn v-if="showCancel" flat dense no-caps size="sm" color="negative"
                :label="t('programsControl.cancelTrip')" @click="emit('cancel')" />
            <q-btn v-if="showUncancel" flat dense no-caps size="sm" color="primary"
                :label="t('programsControl.uncancelTrip')" @click="emit('uncancel')" />
        </div>

        <svg class="absolute inset-0 pointer-events-none" :style="tripDisplayStatusStyle" viewBox="0 0 200 480"
            xmlns="http://www.w3.org/2000/svg">
            <path
                d="M 100 12 C 55 35, 16 130, 16 250 C 16 350, 40 430, 60 455 C 70 462, 85 466, 100 466 C 115 466, 130 462, 140 455 C 160 430, 184 350, 184 250 C 184 130, 145 35, 100 12 Z"
                fill="none" stroke="currentColor" stroke-width="3" />
        </svg>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import {
    buildManifestSlots,
    isControlPanelManifestModifiable,
    isSeatReleaseOpen,
    type ControlPanelBookingTicketRow,
    type ManifestOccupiedSlot,
    type ManifestSlot,
} from '../../utilities/control-panel-manifest';
import {
    controlPanelCardOccupiedCount,
    controlPanelTripDisplayStatusColor,
    hasControlPanelTripDeparted,
    resolveControlPanelDepartedAssignmentLabels,
    resolveControlPanelTripDisplayStatus,
    type ControlPanelTripDisplayStatus,
} from '../../utilities/control-panel-day-board';
import { formatIsoInTimezone } from '../../utilities/program-timezone-datetime';
import {
    CONTROL_PANEL_TRIP_CARD_HEIGHT_PX,
    CONTROL_PANEL_TRIP_CARD_WIDTH_PX,
} from '../../utilities/control-panel-trip-card-layout';

const tripCardSizeStyle = {
    height: `${CONTROL_PANEL_TRIP_CARD_HEIGHT_PX}px`,
    width: `${CONTROL_PANEL_TRIP_CARD_WIDTH_PX}px`,
};

const props = defineProps<{
    card: ControlPanelTripCardModel;
    programTimezone: string;
    nowMs: number;
    boatNamesById?: Readonly<Record<string, string>>;
    guideNamesById?: Readonly<Record<string, string>>;
}>();

const emit = defineEmits<{
    'open-depart': [];
    arrive: [];
    cancel: [];
    uncancel: [];
    'open-walk-in': [];
    'remove-booked-ticket': [ticketId: string, bookingId: string];
    'undo-check-in-passenger': [passengerId: string];
    'remove-passenger': [passengerId: string];
    'check-in-booking': [bookingId: string, tickets: ControlPanelBookingTicketRow[]];
    'release-seats': [];
    'open-booking': [bookingId: string];
}>();
const { t, locale } = useI18n();
const { confirm } = useConfirmDialog();

const productTitle = computed(() =>
    String(props.card.trip.product_name ?? props.card.trip.boatTypeName ?? '—'),
);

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

const totalSeatsLabel = computed((): string =>
    tripCapacity.value == null ? '—' : String(tripCapacity.value),
);

const voyageStatus = computed(() => String(props.card.voyage?.status ?? '').trim());

const tripDisplayStatus = computed((): ControlPanelTripDisplayStatus =>
    resolveControlPanelTripDisplayStatus(props.card.voyage),
);

const tripDisplayStatusLabel = computed((): string => {
    switch (tripDisplayStatus.value) {
        case 'boarding':
            return t('programsControl.tripStatusBoarding');
        case 'on_water':
            return t('programsControl.tripStatusOnWater');
        case 'returned':
            return t('programsControl.tripStatusReturned');
        case 'cancelled':
            return t('programsControl.statusCancelled');
        default:
            return t('programsControl.tripStatusScheduled');
    }
});

const tripDisplayStatusStyle = computed((): { color: string } => ({
    color: controlPanelTripDisplayStatusColor(tripDisplayStatus.value),
}));

const manifestReadOnly = computed(
    () => voyageStatus.value === 'completed' || voyageStatus.value === 'cancelled',
);

const manifestModifiable = computed(() =>
    isControlPanelManifestModifiable(props.card.voyage),
);

const canAddWalkIn = computed(() => manifestModifiable.value);

const manifestSlots = computed((): ManifestSlot[] =>
    buildManifestSlots(props.card, tripCapacity.value ?? 0, manifestModifiable.value),
);

const absentCount = computed((): number =>
    manifestSlots.value.reduce(
        (sum, slot) => (slot.kind === 'absent' ? sum + slot.ticketCount : sum),
        0,
    ),
);

const pendingTickets = computed(() =>
    props.card.pendingBookingGroups.flatMap((group) => group.tickets),
);

const showReleaseSeats = computed(
    () =>
        manifestModifiable.value &&
        pendingTickets.value.length > 0 &&
        isSeatReleaseOpen(props.card.trip.scheduled_departure_at, props.nowMs),
);

const showDepart = computed(() => tripDisplayStatus.value === 'boarding');

const showArrive = computed(() => voyageStatus.value === 'underway');

const showCancel = computed(() => manifestModifiable.value);

const showUncancel = computed(() => {
    if (voyageStatus.value !== 'cancelled') {
        return false;
    }
    const raw = props.card.trip.scheduled_departure_at;
    if (raw == null || String(raw).trim() === '') {
        return true;
    }
    return new Date(String(raw)).getTime() >= Date.now();
});

const showDepartedAssignment = computed(() =>
    hasControlPanelTripDeparted(props.card.voyage),
);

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

function manifestItemCanCheckIn(
    item: ManifestOccupiedSlot,
): item is Exclude<ManifestOccupiedSlot, { kind: 'passenger' }> {
    return item.kind !== 'passenger' && item.canCheckIn;
}

function canRemoveManifestItem(item: ManifestOccupiedSlot): boolean {
    if (voyageStatus.value === 'underway') {
        return item.kind === 'passenger' && item.bookingId != null;
    }
    if (!manifestModifiable.value || item.kind === 'released') {
        return false;
    }
    return item.kind !== 'pendingBooking' || item.canRemove;
}

function removeManifestAriaLabel(item: ManifestOccupiedSlot): string {
    if (item.kind === 'passenger') {
        return t('programsControl.removePassenger');
    }
    return t('programsControl.removeWalkIn');
}

function onEmptySlotClick(): void {
    if (canAddWalkIn.value) {
        emit('open-walk-in');
    }
}

function manifestItemBookingId(item: ManifestOccupiedSlot): string | null {
    if (item.kind === 'passenger') {
        const id = item.bookingId;
        return id != null && String(id).trim().length > 0 ? String(id) : null;
    }

    return String(item.bookingId).trim().length > 0 ? String(item.bookingId) : null;
}

function onBookingNameClick(item: ManifestOccupiedSlot): void {
    const bookingId = manifestItemBookingId(item);
    if (bookingId != null) {
        emit('open-booking', bookingId);
    }
}

function onRemoveManifestItem(item: ManifestOccupiedSlot): void {
    if (item.kind === 'booked') {
        confirm({
            title: t('programsControl.removeWalkIn'),
            message: t('programsControl.removeWalkInConfirm', { name: item.name }),
            onOk: () => emit('remove-booked-ticket', item.ticketId, item.bookingId),
        });
        return;
    }

    if (item.kind === 'pendingBooking') {
        const group = props.card.pendingBookingGroups.find(
            (g) => g.bookingId === item.bookingId,
        );
        const firstTicket = group?.tickets[0];
        if (firstTicket == null) {
            return;
        }
        confirm({
            title: t('programsControl.removeWalkIn'),
            message: t('programsControl.removeWalkInConfirm', { name: item.name }),
            onOk: () =>
                emit('remove-booked-ticket', firstTicket.id, item.bookingId),
        });
        return;
    }

    if (item.kind === 'passenger') {
        if (item.bookingId != null) {
            confirm({
                title: t('programsControl.undoCheckIn'),
                message: t('programsControl.undoCheckInConfirm', { name: item.name }),
                onOk: () => emit('undo-check-in-passenger', item.passengerId),
            });
            return;
        }

        confirm({
            title: t('programsControl.removePassenger'),
            message: t('programsControl.removePassengerConfirm', { name: item.name }),
            onOk: () => emit('remove-passenger', item.passengerId),
        });
    }
}
</script>
