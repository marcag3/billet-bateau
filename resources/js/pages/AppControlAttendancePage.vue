<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('programsAttendance.title')" />
        </template>

        <AppControlPeriodToolbar
            :range="range"
            :shortcut="shortcut"
            @choose-shortcut="chooseShortcut"
            @choose-range="chooseRange"
        />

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
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { QTableProps } from 'quasar';
import AppEntityIndexPageLayout from '../layouts/AppEntityIndexPageLayout.vue';
import AppPageHeader from '../components/ui/AppPageHeader.vue';
import AppControlAdminTable from '../components/control-panel/AppControlAdminTable.vue';
import AppControlPeriodToolbar from '../components/control-panel/AppControlPeriodToolbar.vue';
import { useAttendancePeriodRoute } from '../composables/useAttendancePeriodRoute';
import { usePageLayout } from '../composables/usePageLayout';
import { useProgramAttendance, type TripAttendanceRow } from '../composables/useProgramAttendance';
import { absenceRate } from '../utilities/booking-attendance';
import { formatIsoInTimezone } from '../utilities/program-timezone-datetime';

const { t, locale } = useI18n();

usePageLayout({ documentTitleKey: 'programsAttendance.title' });

const { range, shortcut, chooseShortcut, chooseRange } = useAttendancePeriodRoute();
const { programTimezone, rows, totals } = useProgramAttendance(range);

const summary = computed(() => {
    const counts = totals.value;
    const rate = counts && absenceRate(counts);
    return [
        { label: t('programsAttendance.present'), value: counts?.present ?? '—' },
        { label: t('programsAttendance.absent'), value: counts?.absent ?? '—' },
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
            value: counts?.cancelledByCustomer ?? '—',
        },
        { label: t('programsAttendance.cancelledLate'), value: counts?.cancelledLate ?? '—' },
        { label: t('programsAttendance.cancelledByUs'), value: counts?.cancelledByUs ?? '—' },
        ...(counts !== null && counts.cancelledUnknown > 0
            ? [
                  {
                      label: t('programsAttendance.cancelledUnknown'),
                      value: counts.cancelledUnknown,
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
    ...(totals.value !== null && totals.value.cancelledUnknown > 0 ? [countColumn('cancelledUnknown')] : []),
]);
</script>
