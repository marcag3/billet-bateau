<template>
    <q-banner v-if="showNotFound" class="bg-warning text-dark mb-4" rounded>
        {{ t('programsControlAdmin.voyageNotFound') }}
    </q-banner>

    <!-- `AppFailedListsNotice` says above what to do. -->
    <p v-else-if="currentVoyage === null && hasFailedList('voyages')" class="text-body1">
        {{ t('programsControlAdmin.voyageNotLoaded') }}
    </p>

    <template v-else-if="currentVoyage && savedAssignments && (tripOptions || haveTripsFailed) && voyagesOnWater">
        <AppCardSection :label="t('programsControlAdmin.voyageDetails')">
            <div class="text-body1 q-mb-md">
                {{ t('programsControlAdmin.status') }}:
                <AppTripStatusChip :voyage-status="currentVoyage.status" />
            </div>
            <p v-if="voyageStatus === 'cancelled' && currentVoyage.cancellation_reason"
                class="text-body1 wrap-break-word">
                {{ t('programsControlAdmin.cancellationReason', { reason: currentVoyage.cancellation_reason }) }}
            </p>

            <AppForm :has-changes="hasTypedChanges || hasChangedTimes" :is-saving="isDeleting" @submit="submit">
                <div class="column gap-4">
                    <AppSingleSelect
                        v-model="tripId"
                        v-bind="tripIdProps"
                        :options="tripOptions"
                        :missing-label="t('programsControl.tripNotFound')"
                        :label="t('programsControlAdmin.trip')"
                        :clearable="currentVoyage.trip_id === null"
                        @clear="tripId = ''"
                        :disable="isSubmitting || isDeleting || !fieldsEditable"
                    />
                    <AppSingleSelect
                        v-model="waterRouteId"
                        v-bind="waterRouteIdProps"
                        :options="waterRouteOptions"
                        :missing-label="t('programsControl.waterRouteNotFound')"
                        :label="t('programsControlAdmin.waterRoute')"
                        :disable="isSubmitting || isDeleting || !fieldsEditable"
                    />
                    <AppProgramTimezoneNotice :timezone="programTimezone" />
                    <q-input
                        v-model="scheduledDepartureAt"
                        outlined
                        type="datetime-local"
                        :label="t('programsControlAdmin.scheduledDeparture')"
                        :disable="isSubmitting || isDeleting || !fieldsEditable"
                    />
                    <q-input
                        v-model="startedAt"
                        outlined
                        type="datetime-local"
                        :label="t('programsControlAdmin.startedAt')"
                        :disable="isSubmitting || isDeleting || !timestampsEditable"
                    />
                    <q-input
                        v-model="arrivedAt"
                        outlined
                        type="datetime-local"
                        :label="t('programsControlAdmin.arrivedAt')"
                        :disable="isSubmitting || isDeleting || !timestampsEditable"
                    />
                    <AppMultiSelect
                        v-model="boatIds"
                        :options="boatOptions"
                        :missing-label="t('programsControl.boatNotFound')"
                        :label="t('programsControl.selectBoats')"
                        :disable="isSubmitting || isDeleting || !fieldsEditable || areBoatsUnknown"
                    />
                    <AppMultiSelect
                        v-model="guideIds"
                        :options="guideOptions"
                        :missing-label="t('programsControl.guideNotFound')"
                        :label="t('programsControl.selectGuides')"
                        :disable="isSubmitting || isDeleting || !fieldsEditable || areGuidesUnknown"
                    />
                    <div class="row gap-2 flex-wrap">
                        <AppSubmitButton
                            :label="t('programsControlAdmin.saveVoyage')"
                            :disable="isDeleting || !fieldsEditable"
                        />
                        <q-btn
                            v-if="canDelete"
                            flat
                            color="negative"
                            icon="delete"
                            :label="t('common.delete')"
                            :disable="isSubmitting || isDeleting"
                            @click="confirmDelete"
                        />
                    </div>
                </div>
            </AppForm>
        </AppCardSection>

        <AppCardSection :label="t('programsControlAdmin.voyageActions')">
            <p v-if="blockedActionsReason.length > 0" class="text-body2 q-mb-none">
                {{ blockedActionsReason }}
            </p>
            <AppAlertBanner v-if="canDepart && noBoatNotice !== null" class="mb-4" role="status">
                {{ noBoatNotice }}
            </AppAlertBanner>
            <div v-if="blockedActionsReason.length === 0" class="row gap-2 flex-wrap">
                <q-btn
                    v-if="canDepart"
                    color="primary"
                    no-caps
                    :label="t('programsControl.depart')"
                    :loading="isDeparting"
                    @click="onDepart"
                />
                <q-btn
                    v-if="canArrive"
                    color="primary"
                    no-caps
                    :label="t('programsControl.arrive')"
                    @click="onArrive"
                />
                <q-btn
                    v-if="canRevertDepart"
                    outline
                    color="primary"
                    no-caps
                    :label="t('programsControlAdmin.revertDepart')"
                    @click="onRevertDepart"
                />
                <q-btn
                    v-if="canRevertArrive"
                    outline
                    color="primary"
                    no-caps
                    :label="t('programsControlAdmin.revertArrive')"
                    @click="onRevertArrive"
                />
                <q-btn
                    v-if="canCancel"
                    flat
                    color="negative"
                    no-caps
                    :label="t('programsControl.cancelTrip')"
                    @click="onCancel"
                />
                <q-btn
                    v-if="canUncancel"
                    flat
                    color="primary"
                    no-caps
                    :label="t('programsControl.uncancelTrip')"
                    @click="onUncancel"
                />
            </div>
        </AppCardSection>

        <AppCardSection :label="t('programsControl.passengers')">
            <q-list separator>
                <AppEmptyListRow :rows="peopleOnBoard" :message="t('programsControlAdmin.noPassengers')" />
                <AppControlVoyagePassengerRow
                    v-for="passenger in peopleOnBoard"
                    :key="passenger.id"
                    :passenger="passenger"
                    :can-remove="canDoVoyageAction(currentVoyage, 'removePassenger', passenger)"
                    @open-booking="onViewBooking(String(passenger.booking_id))"
                    @remove="onRemovePassenger(passenger)"
                />
            </q-list>
        </AppCardSection>

        <AppOnWaterConflictDialog ref="conflictDialog" :voyages-on-water="voyagesOnWater" />
    </template>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveQuery } from '../../composables/useLiveQuery';
import { eq } from '@tanstack/db';
import {
    createVoyageAdminFormSchema,
    type VoyageAdminFormValues,
} from '../../models/voyages/voyages.validation';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import {
    programInputToIso,
    instantToProgramInputValue,
} from '../../utilities/datetime-input';
import { boardedPeople } from '../../utilities/boarded-people';
import { inAnyOrder } from '../../utilities/in-any-order';
import { canDoVoyageAction, isDepartureOffered, voyageDeadEnd } from '../../utilities/trip-voyage';
import { getAppPowerSyncContext } from '../../powersync/app-powersync.runtime';
import type { TripWithRelationsRow } from '../../powersync/joined-queries';
import { hasFailedList, rowsOrGivenUp } from '../../powersync/given-up-lists';
import { liveQueryRows } from '../../powersync/live-query-casts';
import type { VoyageOutput } from '../../powersync/voyages.collection';
import type { PassengerOutput } from '../../powersync/passengers.collection';
import { useControlVoyageAdminOps } from '../../composables/useControlVoyageAdminOps';
import { useDepartureBoats } from '../../composables/useDepartureBoats';
import { useManifest } from '../../composables/useManifest';
import { useProgramBoats } from '../../composables/useProgramBoats';
import { useProgramGuides } from '../../composables/useProgramGuides';
import { useProgramTripSelectOptions } from '../../composables/useProgramTripSelectOptions';
import { useProgramWaterRoutes } from '../../composables/useProgramWaterRoutes';
import { useCancellationDialogs } from '../../composables/useCancellationDialogs';
import { useCurrentTime } from '../../composables/useCurrentTime';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { useOnWaterVoyages } from '../../composables/useOnWaterVoyages';
import { useChangeAnnouncement } from '../../composables/useChangeAnnouncement';
import { useFollowedRow, useSavedValues, useSettledRow } from '../../composables/useSavedValues';
import { useNotifyErrorFromCatch } from '../../composables/useNotifyErrorFromCatch';
import AppAlertBanner from '../ui/AppAlertBanner.vue';
import AppCardSection from '../ui/AppCardSection.vue';
import AppEmptyListRow from '../ui/AppEmptyListRow.vue';
import AppForm from '../ui/AppForm.vue';
import AppSubmitButton from '../ui/AppSubmitButton.vue';
import AppTripStatusChip from '../ui/AppTripStatusChip.vue';
import AppMultiSelect from '../molecules/AppMultiSelect.vue';
import AppProgramTimezoneNotice from '../molecules/AppProgramTimezoneNotice.vue';
import AppSingleSelect from '../molecules/AppSingleSelect.vue';
import AppControlVoyagePassengerRow from './AppControlVoyagePassengerRow.vue';
import AppOnWaterConflictDialog from './AppOnWaterConflictDialog.vue';

const props = defineProps<{
    voyageId: string;
}>();

const emit = defineEmits<{
    deleted: [];
    'open-booking': [bookingId: string];
}>();

const powersync = getAppPowerSyncContext();
const { t } = useI18n();
const { confirm } = useConfirmDialog();
const {
    confirmCancelTrip,
    confirmUncancelTrip,
    confirmRevertDeparture,
    confirmRemovePassenger,
    confirmDeleteVoyage,
} = useCancellationDialogs();
const { notifyError } = useNotifyErrorFromCatch();
const { saveAndAnnounce } = useChangeAnnouncement();
const {
    updateVoyage,
    deleteVoyage,
    startDeparture,
    markArrival,
    revertDeparture,
    revertArrival,
    cancelTrip,
    uncancelTrip,
} = useControlVoyageAdminOps();
const manifest = useManifest();

const nowMs = useCurrentTime();
const isDeleting = ref(false);
/** Its row goes before the page or the dialog around this form does. */
const isDeleted = ref(false);
const isDeparting = ref(false);
const scheduledDepartureAt = ref('');
const startedAt = ref('');
const arrivedAt = ref('');

const voyageId = computed(() => String(props.voyageId ?? '').trim());

const { tripOptions, tripRows, programTimezone } = useProgramTripSelectOptions();
const { voyagesOnWater, onWaterMark } = useOnWaterVoyages(programTimezone);
/** Their options stay null, and the page shows the rest. */
const haveTripsFailed = computed(() => tripOptions.value === null && hasFailedList('trips', 'products'));
const conflictDialog = useTemplateRef<InstanceType<typeof AppOnWaterConflictDialog>>('conflictDialog');

const { data: voyageRaw, isReady: isVoyageReady } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.voyages.value;
        const id = voyageId.value.trim();
        if (!col || id.length === 0) {
            return undefined;
        }
        return qb.from({ v: col }).where(({ v }) => eq(v.id, id));
    },
    [powersync.collections.voyages, voyageId],
);

const currentVoyage = computed(() => {
    const rows = liveQueryRows<VoyageOutput>(voyageRaw.value);
    return rows?.[0] ?? null;
});

/** A departure whose trip was deleted has none to choose: its boats are saved without one. */
const schema = computed(() =>
    createVoyageAdminFormSchema(t, { isTripRequired: currentVoyage.value === null || currentVoyage.value.trip_id !== null }),
);
const form = useForm<VoyageAdminFormValues>({
    validationSchema: schema,
    initialValues: {
        tripId: '',
        waterRouteId: '',
        scheduledDepartureAt: null,
        startedAt: null,
        arrivedAt: null,
        boatIds: [],
        guideIds: [],
    },
});
const { handleSubmit, defineField, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);
const [tripId, tripIdProps] = quasarField('tripId');
const [waterRouteId, waterRouteIdProps] = quasarField('waterRouteId');
const [boatIds] = quasarField('boatIds');
const [guideIds] = quasarField('guideIds');

const showNotFound = computed(
    () => isVoyageReady.value && currentVoyage.value == null && !isDeleting.value && !isDeleted.value,
);

const voyageStatus = computed(() => String(currentVoyage.value?.status ?? '').trim());

/** A departure or an arrival that the device has not saved yet does not lock the fields. */
const settledVoyage = useSettledRow(() => currentVoyage.value);
const fieldsEditable = computed(() => canDoVoyageAction(settledVoyage.value, 'edit'));
const timestampsEditable = computed(() => canDoVoyageAction(settledVoyage.value, 'correctTimes'));

const canDelete = computed(() => canDoVoyageAction(currentVoyage.value, 'delete'));
const canDepart = computed(() => isDepartureOffered(linkedVoyage.value));
const canArrive = computed(() => canDoVoyageAction(currentVoyage.value, 'arrive'));
const canRevertDepart = computed(() => canDoVoyageAction(currentVoyage.value, 'revertDeparture'));
const canRevertArrive = computed(() => canDoVoyageAction(currentVoyage.value, 'revertArrival'));
const canCancel = computed(() => canDoVoyageAction(linkedVoyage.value, 'cancel'));
const canUncancel = computed(() => canDoVoyageAction(linkedVoyage.value, 'uncancel', tripMoment.value));

/** The saved trip, whose bookings are cancelled and restored: another one may be selected in the form. */
const savedTrip = computed(
    () => tripRows.value?.find((trip) => trip.id === currentVoyage.value?.trip_id) ?? null,
);

/** For the actions that need the trip: a trip that the device does not have is like none. */
const linkedVoyage = computed(
    () => currentVoyage.value && { ...currentVoyage.value, trip_id: savedTrip.value?.id ?? null },
);

const tripMoment = computed(() => ({
    trip: savedTrip.value,
    timezone: programTimezone.value,
    nowMs: nowMs.value,
}));

/** Why no action is possible, empty when there is one. */
const blockedActionsReason = computed((): string => {
    const block = voyageDeadEnd(linkedVoyage.value, tripMoment.value);
    if (block === null) {
        return '';
    }
    // Without its trip, a departure looks like one whose trip was deleted.
    return t(haveTripsFailed.value ? 'programsControl.tripsNotLoaded' : block);
});

const { data: voyageBoatPivotsRaw } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.voyage_boat.value;
        const id = voyageId.value.trim();
        if (!col || id.length === 0) {
            return undefined;
        }
        return qb.from({ vb: col }).where(({ vb }) => eq(vb.voyage_id, id));
    },
    [powersync.collections.voyage_boat, voyageId],
);

const { data: voyageGuidePivotsRaw } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.voyage_guide.value;
        const id = voyageId.value.trim();
        if (!col || id.length === 0) {
            return undefined;
        }
        return qb.from({ vg: col }).where(({ vg }) => eq(vg.voyage_id, id));
    },
    [powersync.collections.voyage_guide, voyageId],
);

const { data: passengersRaw } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.passengers.value;
        const id = voyageId.value.trim();
        if (!col || id.length === 0) {
            return undefined;
        }
        return qb.from({ p: col }).where(({ p }) => eq(p.voyage_id, id));
    },
    [powersync.collections.passengers, voyageId],
);

const peopleOnBoard = computed(() => {
    const passengers = liveQueryRows<PassengerOutput>(passengersRaw.value);
    return passengers && boardedPeople(passengers);
});

/** In the order of the ids: rows that a save adds come back in another one. */
function assignedIds(rows: Record<string, string | null>[], column: string): string[] {
    return rows
        .map((row) => String(row[column] ?? ''))
        .filter((id) => id.length > 0)
        .sort();
}

const { data: waterRoutesRaw } = useProgramWaterRoutes(powersync.activeProgramIdRef);
const { data: boatsRaw } = useProgramBoats(powersync.activeProgramIdRef);
const { data: guidesRaw } = useProgramGuides(powersync.activeProgramIdRef);

const areBoatsUnknown = computed(() => hasFailedList('voyage_boat'));
const areGuidesUnknown = computed(() => hasFailedList('voyage_guide'));

/**
 * Null until they are loaded: a save would take off the boats and the guides that arrive meanwhile. None once they could
 * not load: their field is then locked, so a save leaves them as they are.
 */
const savedAssignments = computed(() => {
    const boatRows = rowsOrGivenUp<Record<string, string | null>>(voyageBoatPivotsRaw.value, ['voyage_boat']);
    const guideRows = rowsOrGivenUp<Record<string, string | null>>(voyageGuidePivotsRaw.value, ['voyage_guide']);
    return boatRows === null || guideRows === null
        ? null
        : { boatIds: assignedIds(boatRows, 'boat_id'), guideIds: assignedIds(guideRows, 'guide_id') };
});

const { hasChanges: hasTypedChanges, changesOf } = useSavedValues(
    form,
    () => {
        const voyage = currentVoyage.value;
        if (voyage == null || savedAssignments.value === null) {
            return null;
        }
        return {
            id: String(voyage.id),
            values: {
                tripId: String(voyage.trip_id ?? ''),
                waterRouteId: String(voyage.water_route_id ?? ''),
                scheduledDepartureAt:
                    voyage.scheduled_departure_at != null ? String(voyage.scheduled_departure_at) : null,
                startedAt: voyage.started_at != null ? String(voyage.started_at) : null,
                arrivedAt: voyage.arrived_at != null ? String(voyage.arrived_at) : null,
                ...savedAssignments.value,
            },
        };
    },
    {
        asSaved: { boatIds: inAnyOrder, guideIds: inAnyOrder },
        isLocked: (field) =>
            !fieldsEditable.value ||
            (field === 'boatIds' && areBoatsUnknown.value) ||
            (field === 'guideIds' && areGuidesUnknown.value),
    },
);

const times = { scheduledDepartureAt, startedAt, arrivedAt };

const { hasChanges: hasChangedTimes, changesOf: changedTimesOf } = useFollowedRow(
    () => {
        const voyage = currentVoyage.value;
        const timezone = programTimezone.value;
        return voyage == null
            ? null
            : {
                  id: String(voyage.id),
                  values: {
                      scheduledDepartureAt: instantToProgramInputValue(voyage.scheduled_departure_at, timezone),
                      startedAt: instantToProgramInputValue(voyage.started_at, timezone),
                      arrivedAt: instantToProgramInputValue(voyage.arrived_at, timezone),
                  },
              };
    },
    {
        read: (field) => times[field].value,
        write: (values, kept) => {
            for (const field of Object.keys(times) as (keyof typeof times)[]) {
                times[field].value = kept[field] ?? values[field];
            }
        },
        isSaving: isSubmitting,
    },
    { isLocked: () => !timestampsEditable.value },
);

const selectedTrip = computed(
    () => tripRows.value?.find((trip) => String(trip.id) === String(tripId.value ?? '').trim()) ?? null,
);

const waterRouteOptions = computed(() =>
    liveQueryRows<{ id: string; name: string | null }>(waterRoutesRaw.value)?.map((wr) => ({
        value: String(wr.id),
        label: String(wr.name ?? '—'),
    })) ?? null,
);

/** Once the voyage has arrived or is cancelled, what its boats and guides do now says nothing about it. */
function assignmentLabel({ id, name }: { id: string; name: string | null }): string {
    return `${name ?? '—'}${fieldsEditable.value ? onWaterMark(id, voyageId.value) : ''}`;
}

const boatOptions = computed(() =>
    areBoatsUnknown.value ? null : liveQueryRows<{ id: string; name: string | null; retired_at: string | null }>(boatsRaw.value)?.map((b) => ({
        value: String(b.id),
        label: assignmentLabel(b),
        isRetired: b.retired_at != null,
    })) ?? null,
);

const { noBoatNotice, boatsBlock } = useDepartureBoats(() => (areBoatsUnknown.value ? null : boatIds.value), () => boatOptions.value);

const guideOptions = computed(() =>
    areGuidesUnknown.value ? null : liveQueryRows<{ id: string; name: string | null; retired_at: string | null }>(guidesRaw.value)?.map((g) => ({
        value: String(g.id),
        label: assignmentLabel(g),
        isRetired: g.retired_at != null,
    })) ?? null,
);

const submit = handleSubmit(async (values: VoyageAdminFormValues) => {
    const changes = changesOf(values);
    const isoOf = (input: string) => programInputToIso(input, programTimezone.value);
    // An untouched time is not sent: the input stops at the minute, and would lose the stored seconds.
    const changedTimes = changedTimesOf({
        scheduledDepartureAt: isoOf(scheduledDepartureAt.value),
        startedAt: isoOf(startedAt.value),
        arrivedAt: isoOf(arrivedAt.value),
    });
    await saveAndAnnounce(
        () =>
            updateVoyage(
                voyageId.value,
                { tripId: changes.tripId, waterRouteId: changes.waterRouteId, ...changedTimes },
                changes,
            ),
        {
            kind: 'saved',
            done: t('programsControlAdmin.voyageSaved'),
            errorGeneric: t('programsControl.errorGeneric'),
        },
    );
});

function confirmDelete(): void {
    void confirmDeleteVoyage({
        voyageId: voyageId.value,
        onOk: async (seenPassengerIds) => {
            isDeleting.value = true;
            await saveAndAnnounce(
                async () => {
                    const saved = await deleteVoyage(voyageId.value, seenPassengerIds);
                    isDeleted.value = true;
                    emit('deleted');
                    return saved;
                },
                {
                    kind: 'deleted',
                    done: t('programsControlAdmin.voyageDeleted'),
                    errorGeneric: t('programsControl.errorGeneric'),
                },
            );
            isDeleting.value = false;
        },
    });
}

async function onDepart(): Promise<void> {
    const trip = selectedTrip.value;
    const voyage = currentVoyage.value;
    if (trip == null || voyage == null || isDeparting.value) {
        return;
    }
    if (boatsBlock.value !== null) {
        notifyError(null, boatsBlock.value);
        return;
    }
    const assignments = { boatIds: [...boatIds.value], guideIds: [...guideIds.value] };
    const changes = changesOf(assignments);
    isDeparting.value = true;
    try {
        const isConfirmed = await conflictDialog.value?.confirmDeparture({
            tripId: trip.id,
            voyageId: voyage.id,
            ...assignments,
        });
        if (isConfirmed) {
            await startDeparture({
                trip,
                voyageId: voyage.id,
                boatIds: changes.boatIds ?? null,
                guideIds: changes.guideIds ?? null,
            });
        }
    } finally {
        isDeparting.value = false;
    }
}

async function onArrive(): Promise<void> {
    await markArrival(voyageId.value);
}

function onRevertDepart(): void {
    confirmRevertDeparture({ onOk: () => revertDeparture(voyageId.value) });
}

function onRevertArrive(): void {
    confirm({
        title: t('programsControlAdmin.revertArriveTitle'),
        message: t('programsControlAdmin.revertArriveMessage'),
        okLabel: t('programsControlAdmin.revertArrive'),
        cancelLabel: t('programsControlAdmin.keepArrive'),
        isDestructive: true,
        onOk: () => revertArrival(voyageId.value),
    });
}

/** Null once the voyage or its trip is gone, or the page shows another voyage. */
function currentTripOf(id: string): { trip: TripWithRelationsRow; voyage: VoyageOutput } | null {
    const voyage = currentVoyage.value;
    const trip = savedTrip.value;
    return voyage?.id === id && trip !== null ? { trip, voyage } : null;
}

function onCancel(): void {
    const trip = savedTrip.value;
    const voyage = currentVoyage.value;
    if (trip == null || voyage == null) {
        return;
    }
    void confirmCancelTrip({
        currentTrip: () => currentTripOf(voyage.id),
        timezone: programTimezone.value,
        onOk: (reason) =>
            cancelTrip({
                trip,
                voyageId: voyage.id,
                timezone: programTimezone.value,
                reason,
            }),
    });
}

function onUncancel(): void {
    const trip = savedTrip.value;
    const voyage = currentVoyage.value;
    if (trip == null || voyage == null) {
        return;
    }
    void confirmUncancelTrip({
        currentTrip: () => currentTripOf(voyage.id),
        timezone: programTimezone.value,
        onOk: () =>
            uncancelTrip({ trip, voyageId: voyage.id, timezone: programTimezone.value }),
    });
}

function onViewBooking(bookingId: string): void {
    const id = bookingId.trim();
    if (id.length === 0) {
        return;
    }
    emit('open-booking', id);
}

function onRemovePassenger(passenger: PassengerOutput): void {
    confirmRemovePassenger({
        name: passenger.name ?? '—',
        hasBooking: passenger.booking_id !== null,
        onOk: () => manifest.remove({ passenger }),
    });
}
</script>
