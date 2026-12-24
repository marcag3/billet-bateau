<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('programsAttendance.title')" />
        </template>

        <div class="row q-gutter-sm q-mb-md">
            <q-input v-model="startYmd" type="date" :dense="$q.screen.gt.xs" outlined stack-label
                :label="t('programsAttendance.from')" />
            <q-input v-model="endYmd" type="date" :dense="$q.screen.gt.xs" outlined stack-label
                :label="t('programsAttendance.to')" />
        </div>

        <div class="row q-gutter-sm q-mb-md">
            <q-chip v-for="item in summary" :key="item.label" outline>
                {{ item.label }}: {{ item.value }}
            </q-chip>
        </div>

        <AppControlAdminTable
            :rows="rows"
            :columns="columns"
            :rows-per-page-options="[25, 50, 100, 0]"
            :no-data-label="t('programsAttendance.empty')"
        />

        <p class="text-caption text-grey-9 q-mt-sm">{{ t('programsAttendance.help') }}</p>
    </AppEntityIndexPageLayout>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { QTableProps } from 'quasar';
import AppEntityIndexPageLayout from '../layouts/AppEntityIndexPageLayout.vue';
import AppPageHeader from '../components/ui/AppPageHeader.vue';
import AppControlAdminTable from '../components/control-panel/AppControlAdminTable.vue';
import { usePageLayout } from '../composables/usePageLayout';
import { useProgramAttendance, type TripAttendanceRow } from '../composables/useProgramAttendance';
import { absenceRate } from '../utilities/booking-attendance';
import { formatIsoInTimezone } from '../utilities/program-timezone-datetime';

const { t, locale } = useI18n();

usePageLayout({ documentTitleKey: 'programsAttendance.title' });

const startYmd = ref('');
const endYmd = ref('');
const { program, programTimezone, rows, totals } = useProgramAttendance(startYmd, endYmd);

watch(
    () => program.value?.id,
    () => {
        startYmd.value = String(program.value?.start_date ?? '').slice(0, 10);
        endYmd.value = String(program.value?.end_date ?? '').slice(0, 10);
    },
    { immediate: true },
);

const summary = computed(() => {
    const rate = absenceRate(totals.value);
    return [
        { label: t('programsAttendance.present'), value: totals.value.present },
        { label: t('programsAttendance.absent'), value: totals.value.absent },
        {
            label: t('programsAttendance.absenceRate'),
            value:
                rate == null
                    ? '—'
                    : new Intl.NumberFormat(String(locale.value), {
                          style: 'percent',
                          maximumFractionDigits: 1,
                      }).format(rate),
        },
        {
            label: t('programsAttendance.cancelledByCustomer'),
            value: totals.value.cancelledByCustomer,
        },
        { label: t('programsAttendance.cancelledLate'), value: totals.value.cancelledLate },
        { label: t('programsAttendance.cancelledByUs'), value: totals.value.cancelledByUs },
        ...(totals.value.cancelledUnknown > 0
            ? [
                  {
                      label: t('programsAttendance.cancelledUnknown'),
                      value: totals.value.cancelledUnknown,
                  },
              ]
            : []),
    ];
});

function countColumn(
    name: 'cancelledByCustomer' | 'cancelledLate' | 'cancelledByUs' | 'cancelledUnknown',
) {
    return {
        name,
        label: t(`programsAttendance.${name}`),
        field: name,
        align: 'right' as const,
        sortable: true,
        headerClasses: 'whitespace-normal!',
    };
}

function departedColumn(name: 'present' | 'absent') {
    return {
        name,
        label: t(`programsAttendance.${name}`),
        field: name,
        align: 'right' as const,
        sortable: true,
        format: (value: number, row: TripAttendanceRow) => (row.hasDeparted ? String(value) : '—'),
    };
}

const columns = computed((): NonNullable<QTableProps['columns']> => [
    {
        name: 'departure',
        label: t('programsControlAdmin.columnDeparture'),
        field: 'departureAt',
        align: 'left',
        sortable: true,
        format: (value: string) =>
            formatIsoInTimezone(value, programTimezone.value, String(locale.value), {
                dateStyle: 'medium',
                timeStyle: 'short',
            }),
    },
    {
        name: 'product',
        label: t('programsAttendance.product'),
        field: 'productName',
        align: 'left',
        sortable: true,
    },
    departedColumn('present'),
    departedColumn('absent'),
    countColumn('cancelledByCustomer'),
    countColumn('cancelledLate'),
    countColumn('cancelledByUs'),
    ...(totals.value.cancelledUnknown > 0 ? [countColumn('cancelledUnknown')] : []),
]);
</script>
