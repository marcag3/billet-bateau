<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('programsControlAdmin.voyagesTitle')">
                <template #actions>
                    <q-btn
                        color="primary"
                        icon="add"
                        class="min-h-11!"
                        :label="t('programsControlAdmin.addVoyage')"
                        :to="controlContextNamedRoute(route, 'control.voyages.create')"
                    />
                </template>
            </AppPageHeader>
        </template>

        <AppControlDayDateToolbar
            v-model:selected-date-ymd="selectedDateYmd"
            v-model:show-all-dates="showAllDates"
            @prev-day="goPrevDay"
            @next-day="goNextDay"
            @go-today="goToday"
        />

        <AppProgramTimezoneNotice :timezone="programTimezone" />

        <AppControlAdminTable
            ref="table"
            v-model:search="searchText"
            :rows="tableRows"
            :columns="tableColumns"
            :no-data-label="noDataLabel"
            :hidden-matches="hiddenMatches"
            :search-placeholder="t('programsControlAdmin.searchVoyagesPlaceholder')"
            default-sort-column="departure"
            :row-name="voyageRowName"
            @row-click="onVoyageRowClick"
        >
            <template #filters>
                <q-select
                    :model-value="selectedStatuses"
                    :dense="$q.screen.gt.xs"
                    outlined
                    multiple
                    clearable
                    emit-value
                    map-options
                    :label="t('programsControlAdmin.filterByStatus')"
                    :options="statusFilterOptions"
                    style="min-width: 220px"
                    @update:model-value="onStatusesFilterUpdate"
                />
            </template>

            <template #cell-status="{ row }">
                <AppTripStatusChip :voyage-status="row.status" />
            </template>

            <template #cell-actions="{ row }">
                <q-btn
                    v-if="canDoVoyageAction(row, 'delete')"
                    flat
                    dense
                    no-wrap
                    color="negative"
                    icon="delete"
                    :label="t('common.delete')"
                    :aria-label="t('common.actionNamed', { action: t('common.delete'), name: voyageRowName(row) })"
                    @click="() => confirmDelete(row)"
                />
            </template>
        </AppControlAdminTable>

        <AppControlVoyageEditDialog
            v-model:open="voyageEditDialogOpen"
            :voyage-id="voyageEditId"
            @open-booking="onOpenBookingFromVoyage"
        />

        <AppControlBookingEditDialog
            v-model:open="bookingEditDialogOpen"
            :booking-id="bookingEditId"
        />
    </AppEntityIndexPageLayout>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQuasar } from 'quasar';
import { useRoute } from 'vue-router';
import { useLiveQuery } from '../composables/useLiveQuery';
import { eq } from '@tanstack/db';
import type { QTableProps } from 'quasar';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import { formatIsoInTimezone, toIsoOrNull } from '../utilities/program-timezone-datetime';
import { useControlDayDateRoute } from '../composables/useControlDayDateRoute';
import { choiceFilter, dayFilter, useControlTableSearch } from '../composables/useControlTableSearch';
import { controlContextNamedRoute } from '../utilities/control-context-route';
import { tripDisplayStatusLabel } from '../utilities/trip-display-status';
import { boardedPeople, type Boarding } from '../utilities/boarded-people';
import { canDoVoyageAction } from '../utilities/trip-voyage';
import { filterRowsByVoyageStatus } from '../utilities/control-admin-table-filters';
import { useControlVoyageAdminOps } from '../composables/useControlVoyageAdminOps';
import { useCancellationDialogs } from '../composables/useCancellationDialogs';
import { useNotifyErrorFromCatch } from '../composables/useNotifyErrorFromCatch';
import AppEntityIndexPageLayout from '../layouts/AppEntityIndexPageLayout.vue';
import AppPageHeader from '../components/ui/AppPageHeader.vue';
import AppTripStatusChip from '../components/ui/AppTripStatusChip.vue';
import AppControlDayDateToolbar from '../components/control-panel/AppControlDayDateToolbar.vue';
import AppProgramTimezoneNotice from '../components/molecules/AppProgramTimezoneNotice.vue';
import AppControlAdminTable from '../components/control-panel/AppControlAdminTable.vue';
import AppControlVoyageEditDialog from '../components/control-panel/AppControlVoyageEditDialog.vue';
import AppControlBookingEditDialog from '../components/control-panel/AppControlBookingEditDialog.vue';

type VoyageTableRow = {
    id: string;
    status: string | null;
    trip_id: string | null;
    scheduled_departure_at: Date | string | null;
    productName: string | null;
    tripDepartureAt: Date | string | null;
    departureAt: string | null;
    departure: string;
    /** Null until the passengers are loaded. */
    passengerCount: number | null;
};

type TableColumn = NonNullable<QTableProps['columns']>[number];

const VOYAGE_STATUSES = ['draft', 'ready', 'underway', 'completed', 'cancelled'] as const;

const powersync = getAppPowerSyncContext();
const { t, locale } = useI18n();
const $q = useQuasar();
const route = useRoute();
const { confirmDeleteVoyage } = useCancellationDialogs();
const { notifyError } = useNotifyErrorFromCatch();
const { deleteVoyage } = useControlVoyageAdminOps();
const selectedStatuses = ref<string[]>([]);
const voyageEditDialogOpen = ref(false);
const voyageEditId = ref('');
const bookingEditDialogOpen = ref(false);
const bookingEditId = ref('');

function onStatusesFilterUpdate(value: string[] | null): void {
    selectedStatuses.value = value ?? [];
}
const dayView = useControlDayDateRoute();
const {
    selectedDateYmd,
    showAllDates,
    programTimezone,
    goPrevDay,
    goNextDay,
    goToday,
} = dayView;

const activeProgramIdRef = powersync.activeProgramIdRef;

const statusFilterOptions = computed(() =>
    VOYAGE_STATUSES.map((status) => ({
        label: tripDisplayStatusLabel(status, t),
        value: status,
    })),
);

const { data: voyagesRaw } = useLiveQuery(
    (qb) => {
        const voyagesCol = powersync.collections.voyages.value;
        const tripsCol = powersync.collections.trips.value;
        const productsCol = powersync.collections.products.value;
        const boatTypesCol = powersync.collections.boat_types.value;
        const waterRoutesCol = powersync.collections.water_routes.value;
        const passengersCol = powersync.collections.passengers.value;
        const pid = activeProgramIdRef.value.trim();

        if (
            !voyagesCol ||
            !tripsCol ||
            !productsCol ||
            !boatTypesCol ||
            !waterRoutesCol ||
            !passengersCol ||
            pid.length === 0
        ) {
            return undefined;
        }

        return qb
            .from({ v: voyagesCol })
            .leftJoin({ trip: tripsCol }, ({ v, trip }) => eq(v.trip_id, trip.id))
            .leftJoin({ product: productsCol }, ({ trip, product }) =>
                eq(trip.product_id, product.id),
            )
            .where(({ v }) => eq(v.program_id, pid))
            .select(({ v, trip, product }) => ({
                id: v.id,
                status: v.status,
                trip_id: v.trip_id,
                scheduled_departure_at: v.scheduled_departure_at,
                productName: product.name,
                tripDepartureAt: trip.scheduled_departure_at,
            }));
    },
    [
        powersync.collections.voyages,
        powersync.collections.trips,
        powersync.collections.products,
        powersync.collections.boat_types,
        powersync.collections.water_routes,
        powersync.collections.passengers,
        activeProgramIdRef,
    ],
);

const { data: passengersRaw } = useLiveQuery(
    (qb) => {
        const passengersCol = powersync.collections.passengers.value;
        const voyagesCol = powersync.collections.voyages.value;
        const pid = activeProgramIdRef.value.trim();
        if (!passengersCol || !voyagesCol || pid.length === 0) {
            return undefined;
        }
        return qb
            .from({ p: passengersCol })
            .innerJoin({ v: voyagesCol }, ({ p, v }) => eq(p.voyage_id, v.id))
            .where(({ v }) => eq(v.program_id, pid))
            .select(({ p, v }) => ({
                id: p.id,
                voyage_id: v.id,
                booking_ticket_id: p.booking_ticket_id,
            }));
    },
    [powersync.collections.passengers, powersync.collections.voyages, activeProgramIdRef],
);

const passengerCountByVoyageId = computed(() => {
    const rows = liveQueryRows<Boarding & { voyage_id: string }>(passengersRaw.value);
    if (rows === null) {
        return null;
    }
    const passengersByVoyageId = new Map<string, Boarding[]>();
    for (const row of rows) {
        passengersByVoyageId.set(row.voyage_id, [...(passengersByVoyageId.get(row.voyage_id) ?? []), row]);
    }
    return new Map([...passengersByVoyageId].map(([id, passengers]) => [id, boardedPeople(passengers).length]));
});

const voyages = computed((): VoyageTableRow[] | null => {
    const rows = liveQueryRows<Omit<VoyageTableRow, 'passengerCount' | 'departureAt' | 'departure'>>(voyagesRaw.value);
    return rows && rows.map(
        (row) => {
            const departureAt = toIsoOrNull(row.tripDepartureAt ?? row.scheduled_departure_at);
            return {
                ...row,
                departureAt,
                departure: departureLabel(departureAt),
                passengerCount: passengerCountByVoyageId.value && (passengerCountByVoyageId.value.get(String(row.id)) ?? 0),
            };
        },
    );
});

const { searchText, tableRows, hiddenMatches, noDataLabel } = useControlTableSearch<VoyageTableRow>({
    rows: voyages,
    table: useTemplateRef<InstanceType<typeof AppControlAdminTable>>('table'),
    searchableFields: [
        (row) => row.productName,
        (row) => row.departure,
        (row) => tripDisplayStatusLabel(row.status, t),
    ],
    filters: [
        dayFilter(dayView, (count) => t('programsControlAdmin.hiddenByDate', count)),
        choiceFilter(selectedStatuses, filterRowsByVoyageStatus, (count) => t('programsControlAdmin.hiddenByStatus', count)),
    ],
    foundLabel: (count, reasons) => t('programsControlAdmin.voyagesFoundHidden', { count, reasons }, count),
    emptyLabel: () => t('programsControlAdmin.voyagesEmpty'),
    notFoundLabel: () => t('programsControlAdmin.voyagesNotFound'),
});

const tableColumns = computed((): TableColumn[] => [
    {
        name: 'departure',
        label: t('programsControlAdmin.columnDeparture'),
        field: 'departureAt',
        align: 'left',
        sortable: true,
        format: departureLabel,
    },
    {
        name: 'productName',
        label: t('programsControlAdmin.columnProduct'),
        field: 'productName',
        align: 'left',
        sortable: true,
    },
    {
        name: 'status',
        label: t('programsControlAdmin.columnStatus'),
        field: (row: VoyageTableRow) => tripDisplayStatusLabel(row.status, t),
        align: 'left',
        sortable: true,
    },
    {
        name: 'passengerCount',
        label: t('programsControlAdmin.columnPassengers'),
        field: 'passengerCount',
        align: 'right',
        sortable: true,
        format: (count: number | null) => String(count ?? '—'),
    },
    {
        name: 'actions',
        label: t('programsControlAdmin.columnActions'),
        field: 'id',
        align: 'right',
    },
]);

function departureLabel(dep: string | null): string {
    return formatIsoInTimezone(dep ?? '', programTimezone.value, String(locale.value), {
        dateStyle: 'medium',
        timeStyle: 'short',
    });
}

function voyageRowName(row: Record<string, unknown>): string {
    return [row.productName, row.departure].filter(Boolean).join(', ');
}

function onVoyageRowClick(row: Record<string, unknown>): void {
    const voyageId = String(row.id ?? '').trim();
    if (voyageId.length === 0) {
        return;
    }
    voyageEditId.value = voyageId;
    voyageEditDialogOpen.value = true;
}

function onOpenBookingFromVoyage(bookingId: string): void {
    const id = bookingId.trim();
    if (id.length === 0) {
        return;
    }
    bookingEditId.value = id;
    bookingEditDialogOpen.value = true;
}

function confirmDelete(row: VoyageTableRow): void {
    void confirmDeleteVoyage({
        voyageId: String(row.id),
        onOk: async (seenPassengerIds) => {
            try {
                await deleteVoyage(String(row.id), seenPassengerIds);
                $q.notify({ type: 'positive', message: t('programsControlAdmin.voyageDeleted') });
            } catch (error) {
                notifyError(error, t('programsControl.errorGeneric'));
            }
        },
    });
}
</script>
