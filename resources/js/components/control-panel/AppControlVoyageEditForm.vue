<template>
    <q-banner v-if="showNotFound" class="bg-warning text-dark mb-4" rounded>
        {{ t('programsControlAdmin.voyageNotFound') }}
    </q-banner>

    <template v-else-if="currentVoyage">
        <AppCardSection :label="t('programsControlAdmin.voyageDetails')">
            <div class="text-body1 q-mb-md">
                {{ t('programsControlAdmin.status') }}:
                <AppTripStatusChip :voyage-status="currentVoyage.status" />
            </div>
            <p v-if="voyageStatus === 'cancelled' && currentVoyage.cancellation_reason"
                class="text-body1 wrap-break-word">
                {{ t('programsControlAdmin.cancellationReason', { reason: currentVoyage.cancellation_reason }) }}
            </p>

            <q-form @submit.prevent="onSaveSubmit">
                <div class="column gap-4">
                    <q-select
                        v-model="tripId"
                        v-bind="tripIdProps"
                        outlined
                        emit-value
                        map-options
                        :options="tripOptions"
                        :label="t('programsControlAdmin.trip')"
                        :disable="isSubmitting || isDeleting || !fieldsEditable"
                    />
                    <q-select
                        v-model="waterRouteId"
                        v-bind="waterRouteIdProps"
                        outlined
                        emit-value
                        map-options
                        :options="waterRouteOptions"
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
                    <q-select
                        v-model="boatIds"
                        outlined
                        multiple
                        use-chips
                        emit-value
                        map-options
                        :options="boatOptions"
                        :label="t('programsControl.selectBoats')"
                        :disable="isSubmitting || isDeleting || !pivotsEditable"
                    />
                    <q-select
                        v-model="guideIds"
                        outlined
                        multiple
                        use-chips
                        emit-value
                        map-options
                        :options="guideOptions"
                        :label="t('programsControl.selectGuides')"
                        :disable="isSubmitting || isDeleting || !pivotsEditable"
                    />
                    <div class="row gap-2 flex-wrap">
                        <q-btn
                            color="primary"
                            type="submit"
                            :label="t('programsControlAdmin.saveVoyage')"
                            :loading="isSubmitting"
                            :disable="!meta.valid || isSubmitting || isDeleting || !fieldsEditable"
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
            </q-form>
        </AppCardSection>

        <AppCardSection :label="t('programsControlAdmin.voyageActions')">
            <p v-if="blockedActionsReason.length > 0" class="text-body2 q-mb-none">
                {{ blockedActionsReason }}
            </p>
            <div v-else class="row gap-2 flex-wrap">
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
            <AppEmptyListRow :show="passengers.length === 0" :message="t('programsControlAdmin.noPassengers')" />
            <q-list v-if="passengers.length > 0" separator>
                <q-item v-for="passenger in passengers" :key="String(passenger.id)">
                    <q-item-section>{{ passenger.name ?? '—' }}</q-item-section>
                    <q-item-section side>
                        <q-btn
                            v-if="passenger.booking_id"
                            flat
                            dense
                            color="primary"
                            :label="t('programsControlAdmin.viewBooking')"
                            @click="() => onViewBooking(String(passenger.booking_id))"
                        />
                        <q-btn
                            flat
                            dense
                            color="negative"
                            icon="person_remove"
                            :aria-label="t('programsControl.removePassenger')"
                            @click="() => onRemovePassenger(passenger)"
                        />
                    </q-item-section>
                </q-item>
            </q-list>
        </AppCardSection>

        <AppOnWaterConflictDialog ref="conflictDialog" :voyages-on-water="voyagesOnWater" />
    </template>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQuasar } from 'quasar';
import { useLiveQuery } from '@tanstack/vue-db';
import { eq } from '@tanstack/db';
import {
    createVoyageAdminFormSchema,
    type VoyageAdminFormValues,
} from '../../models/voyages/voyages.validation';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import {
    changedProgramInputToIso,
    instantToProgramInputValue,
} from '../../utilities/datetime-input';
import { canDeleteVoyage, canRestoreTrip } from '../../utilities/trip-voyage';
import { getAppPowerSyncContext } from '../../powersync/app-powersync.runtime';
import { liveQueryRows } from '../../powersync/live-query-casts';
import type { VoyageOutput } from '../../powersync/voyages.collection';
import type { PassengerOutput } from '../../powersync/passengers.collection';
import { useControlVoyageAdminOps } from '../../composables/useControlVoyageAdminOps';
import { useProgramTripSelectOptions } from '../../composables/useProgramTripSelectOptions';
import { useCancellationDialogs } from '../../composables/useCancellationDialogs';
import { useCurrentTime } from '../../composables/useCurrentTime';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { useOnWaterVoyages } from '../../composables/useOnWaterVoyages';
import { useNotifyAsyncAction } from '../../composables/useNotifyAsyncAction';
import { useFollowedRow, useSavedValues } from '../../composables/useSavedValues';
import { useNotifyErrorFromCatch } from '../../composables/useNotifyErrorFromCatch';
import AppCardSection from '../ui/AppCardSection.vue';
import AppEmptyListRow from '../ui/AppEmptyListRow.vue';
import AppTripStatusChip from '../ui/AppTripStatusChip.vue';
import AppProgramTimezoneNotice from '../molecules/AppProgramTimezoneNotice.vue';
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
const $q = useQuasar();
const { confirm } = useConfirmDialog();
const { confirmCancelTrip, confirmUncancelTrip, confirmRevertDeparture, confirmDeleteVoyage } = useCancellationDialogs();
const { notifyError } = useNotifyErrorFromCatch();
const { runWithNotify } = useNotifyAsyncAction();
const {
    updateVoyage,
    deleteVoyage,
    startDeparture,
    markArrival,
    revertDeparture,
    revertArrival,
    removePassenger,
    cancelTrip,
    uncancelTrip,
} = useControlVoyageAdminOps();

const nowMs = useCurrentTime();
const isDeleting = ref(false);
const isDeparting = ref(false);
const scheduledDepartureAt = ref('');
const startedAt = ref('');
const arrivedAt = ref('');

const voyageId = computed(() => String(props.voyageId ?? '').trim());

const { tripOptions, tripRows, programTimezone } = useProgramTripSelectOptions();
const { voyagesOnWater, onWaterMark } = useOnWaterVoyages(programTimezone);
const conflictDialog = useTemplateRef<InstanceType<typeof AppOnWaterConflictDialog>>('conflictDialog');

const schema = createVoyageAdminFormSchema(t);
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
const { handleSubmit, defineField, meta, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);
const [tripId, tripIdProps] = quasarField('tripId');
const [waterRouteId, waterRouteIdProps] = quasarField('waterRouteId');
const [boatIds] = quasarField('boatIds');
const [guideIds] = quasarField('guideIds');

const { data: voyageRaw } = useLiveQuery(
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
    return rows[0] ?? null;
});

const showNotFound = computed(
    () => voyageId.value.length > 0 && voyageRaw.value != null && currentVoyage.value == null,
);

const voyageStatus = computed(() => String(currentVoyage.value?.status ?? '').trim());

const fieldsEditable = computed(
    () => voyageStatus.value !== 'completed' && voyageStatus.value !== 'cancelled',
);
const timestampsEditable = computed(() => voyageStatus.value !== 'cancelled');
const pivotsEditable = computed(
    () =>
        voyageStatus.value !== 'completed' &&
        voyageStatus.value !== 'cancelled',
);

const canDelete = computed(
    () => currentVoyage.value != null && canDeleteVoyage(currentVoyage.value),
);
const canDepart = computed(() => voyageStatus.value === 'ready');
const canArrive = computed(() => voyageStatus.value === 'underway');
const canRevertDepart = computed(() => voyageStatus.value === 'underway');
const canRevertArrive = computed(() => voyageStatus.value === 'completed');
const canCancel = computed(
    () =>
        voyageStatus.value !== 'underway' &&
        voyageStatus.value !== 'completed' &&
        voyageStatus.value !== 'cancelled',
);
const canUncancel = computed(() => voyageStatus.value === 'cancelled');

/** The saved trip, whose bookings are cancelled and restored: another one may be selected in the form. */
const savedTrip = computed(
    () => tripRows.value.find((trip) => trip.id === currentVoyage.value?.trip_id) ?? null,
);

/** Why no action is possible, empty when there is one. */
const blockedActionsReason = computed((): string => {
    const hasTrip = currentVoyage.value?.trip_id != null;

    if (voyageStatus.value === 'cancelled') {
        if (!hasTrip) {
            return t('programsControlAdmin.cancelledVoyageWithoutTrip');
        }
        const isDayOver =
            savedTrip.value !== null &&
            !canRestoreTrip(savedTrip.value, programTimezone.value, nowMs.value);
        return isDayOver ? t('programsControl.uncancelTripDayOver') : '';
    }

    return !hasTrip && canCancel.value ? t('programsControlAdmin.voyageWithoutTrip') : '';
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

const passengers = computed(() => liveQueryRows<PassengerOutput>(passengersRaw.value));

/** In the order of the ids: rows that a save adds come back in another one. */
function assignedIds(rows: Record<string, string | null>[], column: string): string[] {
    return rows
        .map((row) => String(row[column] ?? ''))
        .filter((id) => id.length > 0)
        .sort();
}

const inAnyOrder = (ids: string[]): string[] => [...ids].sort();

useSavedValues(
    form,
    () => {
        const voyage = currentVoyage.value;
        if (voyage == null) {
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
                boatIds: assignedIds(liveQueryRows(voyageBoatPivotsRaw.value), 'boat_id'),
                guideIds: assignedIds(liveQueryRows(voyageGuidePivotsRaw.value), 'guide_id'),
            },
        };
    },
    { asSaved: { boatIds: inAnyOrder, guideIds: inAnyOrder }, isLocked: () => !fieldsEditable.value },
);

const times = { scheduledDepartureAt, startedAt, arrivedAt };

useFollowedRow(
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

const hasChanges = computed(
    () =>
        meta.value.dirty ||
        [
            [scheduledDepartureAt.value, currentVoyage.value?.scheduled_departure_at] as const,
            [startedAt.value, currentVoyage.value?.started_at] as const,
            [arrivedAt.value, currentVoyage.value?.arrived_at] as const,
        ].some(([value, saved]) => changedProgramInputToIso(value, saved, programTimezone.value) !== undefined),
);

defineExpose({ hasChanges, isSaving: computed(() => isSubmitting.value || isDeleting.value) });

const selectedTrip = computed(
    () => tripRows.value.find((trip) => String(trip.id) === String(tripId.value ?? '').trim()) ?? null,
);

const { data: waterRoutesRaw } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.water_routes.value;
        const pid = powersync.activeProgramIdRef.value.trim();
        if (!col || pid.length === 0) {
            return undefined;
        }
        return qb.from({ wr: col }).where(({ wr }) => eq(wr.program_id, pid));
    },
    [powersync.collections.water_routes, powersync.activeProgramIdRef],
);

const waterRouteOptions = computed(() =>
    liveQueryRows<{ id: string; name: string | null }>(waterRoutesRaw.value).map((wr) => ({
        value: String(wr.id),
        label: String(wr.name ?? '—'),
    })),
);

/** Once the voyage has arrived or is cancelled, what its boats and guides do now says nothing about it. */
function assignmentLabel({ id, name }: { id: string; name: string | null }): string {
    return `${name ?? '—'}${pivotsEditable.value ? onWaterMark(id, voyageId.value) : ''}`;
}

const { data: boatsRaw } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.boats.value;
        const pid = powersync.activeProgramIdRef.value.trim();
        if (!col || pid.length === 0) {
            return undefined;
        }
        return qb.from({ b: col }).where(({ b }) => eq(b.program_id, pid));
    },
    [powersync.collections.boats, powersync.activeProgramIdRef],
);

const boatOptions = computed(() =>
    liveQueryRows<{ id: string; name: string | null }>(boatsRaw.value).map((b) => ({
        value: String(b.id),
        label: assignmentLabel(b),
    })),
);

const { data: guidesRaw } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.guides.value;
        const pid = powersync.activeProgramIdRef.value.trim();
        if (!col || pid.length === 0) {
            return undefined;
        }
        return qb.from({ g: col }).where(({ g }) => eq(g.program_id, pid));
    },
    [powersync.collections.guides, powersync.activeProgramIdRef],
);

const guideOptions = computed(() =>
    liveQueryRows<{ id: string; name: string | null }>(guidesRaw.value).map((g) => ({
        value: String(g.id),
        label: assignmentLabel(g),
    })),
);

const onSaveSubmit = handleSubmit(async (values: VoyageAdminFormValues) => {
    const voyage = currentVoyage.value;
    const timezone = programTimezone.value;
    await runWithNotify(
        async () => {
            await updateVoyage(
                voyageId.value,
                {
                    tripId: values.tripId,
                    waterRouteId: values.waterRouteId,
                    scheduledDepartureAt: changedProgramInputToIso(
                        scheduledDepartureAt.value,
                        voyage?.scheduled_departure_at,
                        timezone,
                    ),
                    startedAt: changedProgramInputToIso(startedAt.value, voyage?.started_at, timezone),
                    arrivedAt: changedProgramInputToIso(arrivedAt.value, voyage?.arrived_at, timezone),
                },
                {
                    boatIds: values.boatIds,
                    guideIds: values.guideIds,
                },
            );
        },
        {
            successMessage: t('programsControlAdmin.voyageSaved'),
            errorGeneric: t('programsControl.errorGeneric'),
        },
    );
});

function confirmDelete(): void {
    confirmDeleteVoyage({
        passengerCount: passengers.value.length,
        onOk: async () => {
            isDeleting.value = true;
            try {
                await deleteVoyage(voyageId.value);
                $q.notify({ type: 'positive', message: t('programsControlAdmin.voyageDeleted') });
                emit('deleted');
            } catch (error) {
                notifyError(error, t('programsControl.errorGeneric'));
            } finally {
                isDeleting.value = false;
            }
        },
    });
}

async function onDepart(): Promise<void> {
    const trip = selectedTrip.value;
    const voyage = currentVoyage.value;
    if (trip == null || voyage == null || isDeparting.value) {
        return;
    }
    if (boatIds.value.length === 0) {
        notifyError(new Error(t('programsControl.boatsRequired')), t('programsControl.boatsRequired'));
        return;
    }
    const assignments = { boatIds: [...boatIds.value], guideIds: [...guideIds.value] };
    isDeparting.value = true;
    try {
        const isConfirmed = await conflictDialog.value?.confirmDeparture({
            tripId: trip.id,
            voyageId: voyage.id,
            ...assignments,
        });
        if (isConfirmed) {
            await startDeparture({ trip, existingVoyage: voyage, ...assignments });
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

function onCancel(): void {
    const trip = savedTrip.value;
    if (trip == null) {
        return;
    }
    confirmCancelTrip({
        trip,
        voyage: currentVoyage.value,
        timezone: programTimezone.value,
        onOk: (reason) =>
            cancelTrip({
                trip,
                existingVoyage: currentVoyage.value,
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
    confirmUncancelTrip({
        trip,
        voyage,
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
    confirm({
        title: t('programsControl.removePassengerTitle'),
        message: t('programsControl.removePassengerConfirm', { name: passenger.name ?? '—' }),
        okLabel: t('programsControl.removePassenger'),
        cancelLabel: t('common.keep'),
        isDestructive: true,
        onOk: () => removePassenger(String(passenger.id)),
    });
}
</script>
