<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('programsControlAdmin.bookingsTitle')">
                <template #actions>
                    <q-btn
                        color="primary"
                        icon="add"
                        class="min-h-11!"
                        :label="t('programsControlAdmin.addBooking')"
                        :to="controlContextNamedRoute(route, 'control.bookings.create')"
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
        >
            <template #trailing>
                <q-toggle
                    v-model="showCancelledBookings"
                    dense
                    class="min-h-11"
                    :label="t('programsControlAdmin.showCancelledBookings')"
                />
                <q-chip outline>
                    {{ t('programsControlAdmin.totalTickets') }}: {{ totalFilteredTickets ?? '—' }}
                </q-chip>
            </template>
        </AppControlDayDateToolbar>

        <AppProgramTimezoneNotice :timezone="programTimezone" />

        <AppControlAdminTable
            ref="table"
            v-model:search="searchText"
            :rows="tableRows"
            :is-ready="areBookingsReady"
            :columns="tableColumns"
            :no-data-label="noDataLabel"
            :hidden-matches="hiddenMatches"
            :search-placeholder="t('programsControlAdmin.searchBookingsPlaceholder')"
            default-sort-column="departure"
            :row-name="bookingRowName"
            :row-class="bookingRowClass"
            @row-click="onBookingRowClick"
        >
            <template #filters>
                <q-select
                    :model-value="selectedCheckInStates"
                    :dense="$q.screen.gt.xs"
                    outlined
                    multiple
                    clearable
                    emit-value
                    map-options
                    :label="t('programsControlAdmin.filterByCheckIn')"
                    :options="checkInFilterOptions"
                    style="min-width: 220px"
                    @update:model-value="onCheckInFilterUpdate"
                />
            </template>

            <template #cell-contact_name="{ row }">
                {{ row.contact_name ?? '—' }}
            </template>

            <template #cell-contact_phone="{ row }">
                {{ row.contact_phone ?? '—' }}
            </template>

            <template #cell-checkIn="{ row }">
                <template v-if="!areCheckInsReady || !arePassengersReady">—</template>
                <template v-else>
                    {{ checkInFilterLabel(row.isCheckedIn ? 'checked_in' : 'not_checked_in') }}
                    <template v-if="row.isCheckedIn && row.boardedCount < row.ticketCount">
                        ({{ row.boardedCount }}/{{ row.ticketCount }})
                    </template>
                </template>
            </template>

            <template
                v-for="question in bookingQuestions"
                :key="question"
                #[`cell-${questionColumnName(question)}`]="{ row }"
            >
                {{ customAnswerLabel(row, question) }}
            </template>

            <template #cell-actions="{ row }">
                <q-btn
                    v-if="row.cancelBlock === null"
                    flat
                    dense
                    no-wrap
                    color="negative"
                    icon="cancel"
                    :label="t('common.cancel')"
                    :aria-label="t('common.actionNamed', { action: t('common.cancel'), name: bookingRowName(row) })"
                    @click="() => confirmCancelBooking(row)"
                />
                <span
                    v-else-if="row.cancelBlock !== undefined && !row.isCancelled"
                    class="inline-block w-56 text-left text-body2 text-grey-9 whitespace-normal"
                >
                    {{ t(row.cancelBlock) }}
                </span>
            </template>

        </AppControlAdminTable>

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
import type { PassengerOutput } from '../powersync/passengers.collection';
import { useBookingAdminCrud } from '../composables/useBookingAdminCrud';
import { useCurrentTime } from '../composables/useCurrentTime';
import { useCancellationDialogs } from '../composables/useCancellationDialogs';
import { useNotifyErrorFromCatch } from '../composables/useNotifyErrorFromCatch';
import { formatIsoInTimezone, toIsoOrNull } from '../utilities/program-timezone-datetime';
import { useControlDayDateRoute } from '../composables/useControlDayDateRoute';
import { useProgram } from '../composables/useProgram';
import { choiceFilter, dayFilter, useControlTableSearch } from '../composables/useControlTableSearch';
import { boardedPeople } from '../utilities/boarded-people';
import { bookingActionBlock, isBookingCancelled } from '../utilities/booking-actions';
import { bookingConfirmationState, type BookingConfirmationState } from '../utilities/booking-confirmation';
import { currentVoyageByTripId } from '../utilities/trip-voyage';
import { controlContextNamedRoute } from '../utilities/control-context-route';
import {
    CHECK_IN_FILTER_VALUES,
    filterRowsByCheckIn,
} from '../utilities/control-admin-table-filters';
import {
    parseBookingTicketCustomFields,
    parseProgramBookingQuestions,
} from '../utilities/program-booking-questions';
import AppEntityIndexPageLayout from '../layouts/AppEntityIndexPageLayout.vue';
import AppPageHeader from '../components/ui/AppPageHeader.vue';
import AppControlDayDateToolbar from '../components/control-panel/AppControlDayDateToolbar.vue';
import AppProgramTimezoneNotice from '../components/molecules/AppProgramTimezoneNotice.vue';
import AppControlAdminTable from '../components/control-panel/AppControlAdminTable.vue';
import AppControlBookingEditDialog from '../components/control-panel/AppControlBookingEditDialog.vue';

type BookingTableRow = {
    id: string;
    contact_name: string | null;
    contact_email: string | null;
    contact_phone: string | null;
    trip_id: string | null;
    tripDepartureAt: Date | string | null;
    departureAt: string | null;
    departure: string;
    deleted_at: string | null;
    isCancelled: boolean;
    ticketCount: number;
    isCheckedIn: boolean;
    boardedCount: number;
    confirmation_expires_at: string | null;
    confirmation: BookingConfirmationState;
    customAnswers: Record<string, string>;
    /** Why staff cannot cancel it: the key of the text. Null when they can, undefined until the rows are loaded. */
    cancelBlock: string | null | undefined;
};

type TableColumn = NonNullable<QTableProps['columns']>[number];

const CONFIRMATION_LABEL_KEYS: Record<BookingConfirmationState, string> = {
    confirmed: 'programsControlAdmin.confirmationConfirmed',
    pending: 'programsControlAdmin.confirmationPending',
    expired: 'programsControlAdmin.confirmationExpired',
};

const nowMs = useCurrentTime();
const powersync = getAppPowerSyncContext();
const { t, locale } = useI18n();
const $q = useQuasar();
const route = useRoute();
const { confirmCancelBooking: openCancelBookingDialog } = useCancellationDialogs();
const { notifyError } = useNotifyErrorFromCatch();
const { cancelBooking } = useBookingAdminCrud();
const showCancelledBookings = ref(false);
const selectedCheckInStates = ref<string[]>([]);

function onCheckInFilterUpdate(value: string[] | null): void {
    selectedCheckInStates.value = value ?? [];
}

const checkInFilterOptions = computed(() =>
    CHECK_IN_FILTER_VALUES.map((state) => ({
        label: checkInFilterLabel(state),
        value: state,
    })),
);
const bookingEditDialogOpen = ref(false);
const bookingEditId = ref('');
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

const program = useProgram(activeProgramIdRef);
const bookingQuestions = computed(() => parseProgramBookingQuestions(program.value?.booking_questions));

const { data: bookingsRaw, isReady: areBookingsReady } = useLiveQuery(
    (qb) => {
        const bookingsCol = powersync.collections.bookings.value;
        const tripsCol = powersync.collections.trips.value;
        const pid = activeProgramIdRef.value.trim();
        if (!bookingsCol || !tripsCol || pid.length === 0) {
            return undefined;
        }
        return qb
            .from({ b: bookingsCol })
            .leftJoin({ trip: tripsCol }, ({ b, trip }) => eq(b.trip_id, trip.id))
            .where(({ b }) => eq(b.program_id, pid))
            .select(({ b, trip }) => ({
                id: b.id,
                contact_name: b.contact_name,
                contact_email: b.contact_email,
                contact_phone: b.contact_phone,
                trip_id: b.trip_id,
                tripDepartureAt: trip.scheduled_departure_at,
                deleted_at: b.deleted_at,
                confirmation_expires_at: b.confirmation_expires_at,
            }));
    },
    [powersync.collections.bookings, powersync.collections.trips, activeProgramIdRef],
);

const { data: voyagesRaw, isReady: areVoyagesReady } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.voyages.value;
        const pid = activeProgramIdRef.value.trim();
        return col && pid.length > 0
            ? qb
                  .from({ v: col })
                  .where(({ v }) => eq(v.program_id, pid))
                  .select(({ v }) => ({ id: v.id, trip_id: v.trip_id, status: v.status }))
            : undefined;
    },
    [powersync.collections.voyages, activeProgramIdRef],
);

const voyageByTripId = computed(() =>
    currentVoyageByTripId(
        liveQueryRows<{ id: string; trip_id: string | null; status: string | null }>(voyagesRaw.value),
    ),
);

const { data: ticketsRaw, isReady: areTicketsReady } = useLiveQuery(
    (qb) => {
        const ticketsCol = powersync.collections.booking_tickets.value;
        const bookingsCol = powersync.collections.bookings.value;
        const pid = activeProgramIdRef.value.trim();
        if (!ticketsCol || !bookingsCol || pid.length === 0) {
            return undefined;
        }
        return qb
            .from({ bt: ticketsCol })
            .innerJoin({ b: bookingsCol }, ({ bt, b }) => eq(bt.booking_id, b.id))
            .where(({ b }) => eq(b.program_id, pid))
            .select(({ bt, b }) => ({
                bookingId: b.id,
                ticketId: bt.id,
                custom_fields: bt.custom_fields,
            }));
    },
    [powersync.collections.booking_tickets, powersync.collections.bookings, activeProgramIdRef],
);

const { data: checkInsRaw, isReady: areCheckInsReady } = useLiveQuery(
    (qb) => {
        const checkInsCol = powersync.collections.check_ins.value;
        const bookingsCol = powersync.collections.bookings.value;
        const pid = activeProgramIdRef.value.trim();
        if (!checkInsCol || !bookingsCol || pid.length === 0) {
            return undefined;
        }
        return qb
            .from({ ci: checkInsCol })
            .innerJoin({ b: bookingsCol }, ({ ci, b }) => eq(ci.booking_id, b.id))
            .where(({ b }) => eq(b.program_id, pid))
            .select(({ ci, b }) => ({
                bookingId: b.id,
                checkInId: ci.id,
            }));
    },
    [powersync.collections.check_ins, powersync.collections.bookings, activeProgramIdRef],
);

const { data: passengersRaw, isReady: arePassengersReady } = useLiveQuery(
    (qb) => {
        const col = powersync.collections.passengers.value;
        return col
            ? qb.from({ pa: col }).select(({ pa }) => ({
                  id: pa.id,
                  booking_id: pa.booking_id,
                  booking_ticket_id: pa.booking_ticket_id,
              }))
            : undefined;
    },
    [powersync.collections.passengers],
);

const boardedCountByBookingId = computed(() => {
    const map = new Map<string, number>();
    const passengers = liveQueryRows<Pick<PassengerOutput, 'id' | 'booking_id' | 'booking_ticket_id'>>(passengersRaw.value);
    for (const { booking_id: bookingId } of boardedPeople(passengers)) {
        if (bookingId != null) {
            map.set(bookingId, (map.get(bookingId) ?? 0) + 1);
        }
    }
    return map;
});

const ticketCountByBookingId = computed(() => {
    const map = new Map<string, number>();
    for (const row of liveQueryRows<{ bookingId: string }>(ticketsRaw.value)) {
        const id = String(row.bookingId ?? '').trim();
        if (id.length === 0) {
            continue;
        }
        map.set(id, (map.get(id) ?? 0) + 1);
    }
    return map;
});

const customAnswersByBookingId = computed(() => {
    const map = new Map<string, Record<string, string>>();
    for (const row of liveQueryRows<{
        bookingId: string;
        custom_fields: unknown;
    }>(ticketsRaw.value)) {
        const id = String(row.bookingId ?? '').trim();
        if (id.length === 0 || map.has(id)) {
            continue;
        }
        map.set(id, parseBookingTicketCustomFields(row.custom_fields));
    }
    return map;
});

const checkedInBookingIds = computed(() => {
    const set = new Set<string>();
    for (const row of liveQueryRows<{ bookingId: string }>(checkInsRaw.value)) {
        const id = String(row.bookingId ?? '').trim();
        if (id.length > 0) {
            set.add(id);
        }
    }
    return set;
});

function cancelBlockOf(booking: Pick<BookingTableRow, 'id' | 'trip_id' | 'deleted_at'>): string | null | undefined {
    if (!areVoyagesReady.value || !areTicketsReady.value || !arePassengersReady.value) {
        return undefined;
    }
    const situation = {
        booking,
        voyage: voyageByTripId.value.get(String(booking.trip_id)) ?? null,
        ticketCount: ticketCountByBookingId.value.get(booking.id) ?? 0,
        passengerCount: boardedCountByBookingId.value.get(booking.id) ?? 0,
    };
    return bookingActionBlock(situation, 'cancel');
}

const bookings = computed((): BookingTableRow[] =>
    liveQueryRows<Omit<BookingTableRow, 'isCancelled' | 'ticketCount' | 'isCheckedIn' | 'boardedCount' | 'confirmation' | 'customAnswers' | 'cancelBlock' | 'departureAt' | 'departure'>>(bookingsRaw.value)
        .map((row) => ({
            ...row,
            departureAt: toIsoOrNull(row.tripDepartureAt),
            departure: departureLabel(toIsoOrNull(row.tripDepartureAt)),
            isCancelled: isBookingCancelled(row.deleted_at),
            ticketCount: ticketCountByBookingId.value.get(String(row.id)) ?? 0,
            isCheckedIn: checkedInBookingIds.value.has(String(row.id)),
            boardedCount: boardedCountByBookingId.value.get(String(row.id)) ?? 0,
            confirmation: bookingConfirmationState(row.confirmation_expires_at, nowMs.value),
            customAnswers: customAnswersByBookingId.value.get(String(row.id)) ?? {},
            cancelBlock: cancelBlockOf(row),
        })),
);

const { searchText, tableRows, hiddenMatches, noDataLabel } = useControlTableSearch<BookingTableRow>({
    rows: bookings,
    table: useTemplateRef<InstanceType<typeof AppControlAdminTable>>('table'),
    searchableFields: [
        (row) => row.contact_name,
        (row) => row.contact_email,
        (row) => row.contact_phone,
        (row) => row.departure,
        (row) => Object.values(row.customAnswers).join(' '),
    ],
    phoneField: (row) => row.contact_phone,
    filters: [
        dayFilter(dayView, (count) => t('programsControlAdmin.hiddenByDate', count)),
        choiceFilter(selectedCheckInStates, filterRowsByCheckIn, (count) => t('programsControlAdmin.hiddenByCheckIn', count)),
        {
            apply: (rows) => rows.filter((row) => row.isCancelled === showCancelledBookings.value),
            reveal: () => {
                const isShown = showCancelledBookings.value;
                showCancelledBookings.value = !isShown;
                return () => {
                    showCancelledBookings.value = isShown;
                };
            },
            reason: (count) =>
                showCancelledBookings.value
                    ? t('programsControlAdmin.hiddenAsNotCancelled', count)
                    : t('programsControlAdmin.hiddenAsCancelled', count),
        },
    ],
    foundLabel: (count, reasons) => t('programsControlAdmin.bookingsFoundHidden', { count, reasons }, count),
    emptyLabel: () => t('programsControlAdmin.bookingsEmpty'),
    notFoundLabel: () => t('programsControlAdmin.bookingsNotFound'),
});

/** Bookings that were not confirmed in time only count whoever boarded anyway. Null until the rows are loaded. */
const totalFilteredTickets = computed((): number | null =>
    areBookingsReady.value && areTicketsReady.value && arePassengersReady.value
        ? tableRows.value.reduce(
              (sum, row) => sum + (row.confirmation === 'expired' ? row.boardedCount : row.ticketCount),
              0,
          )
        : null,
);

const tableColumns = computed((): TableColumn[] => {
    const questionColumns: TableColumn[] = bookingQuestions.value.map((question) => ({
        name: questionColumnName(question),
        label: question,
        field: (row: BookingTableRow) => row.customAnswers[question] || null,
        align: 'left',
        sortable: true,
        sort: (a: string, b: string) => a.localeCompare(b, String(locale.value), { numeric: true }),
        headerClasses: 'whitespace-normal!',
        headerStyle: 'min-width: 10rem',
    }));

    return [
        {
            name: 'contact_name',
            label: t('programsControlAdmin.columnContact'),
            field: 'contact_name',
            align: 'left',
            sortable: true,
        },
        {
            name: 'contact_email',
            label: t('programsControlAdmin.columnEmail'),
            field: 'contact_email',
            align: 'left',
            sortable: true,
        },
        {
            name: 'contact_phone',
            label: t('programsControlAdmin.columnPhone'),
            field: 'contact_phone',
            align: 'left',
            sortable: true,
        },
        {
            name: 'departure',
            label: t('programsControlAdmin.columnDeparture'),
            field: 'departureAt',
            align: 'left',
            sortable: true,
            format: departureLabel,
        },
        {
            name: 'ticketCount',
            label: t('programsControlAdmin.columnTickets'),
            field: 'ticketCount',
            align: 'right',
            sortable: true,
            format: (count: number) => (areTicketsReady.value ? String(count) : '—'),
        },
        {
            name: 'confirmation',
            label: t('programsControlAdmin.columnConfirmation'),
            field: (row: BookingTableRow) => t(CONFIRMATION_LABEL_KEYS[row.confirmation]),
            align: 'left',
            sortable: true,
        },
        {
            name: 'checkIn',
            label: t('programsControlAdmin.columnCheckIn'),
            field: (row: BookingTableRow) => checkInFilterLabel(
                row.isCheckedIn ? 'checked_in' : 'not_checked_in',
            ),
            align: 'left',
            sortable: true,
        },
        ...questionColumns,
        {
            name: 'actions',
            label: t('programsControlAdmin.columnActions'),
            field: 'id',
            align: 'right',
        },
    ];
});

function confirmCancelBooking(row: BookingTableRow): void {
    void openCancelBookingDialog({
        bookingId: String(row.id),
        name: row.contact_name ?? '—',
        ticketCount: row.ticketCount,
        departure: row.departure,
        onOk: async (announced) => {
            try {
                await cancelBooking(String(row.id), announced);
                $q.notify({ type: 'positive', message: t('programsControlAdmin.bookingCancelled') });
            } catch (error) {
                notifyError(error, t('programsControl.errorGeneric'));
            }
        },
    });
}

function checkInFilterLabel(state: (typeof CHECK_IN_FILTER_VALUES)[number]): string {
    return state === 'checked_in'
        ? t('programsControlAdmin.checkedIn')
        : t('programsControlAdmin.notCheckedIn');
}

function questionColumnName(question: string): string {
    return `question_${question.replace(/[^a-zA-Z0-9]+/g, '_')}`;
}

function customAnswerLabel(row: BookingTableRow, question: string): string {
    const answer = row.customAnswers[question];
    return answer != null && answer.length > 0 ? answer : '—';
}

function departureLabel(dep: string | null): string {
    return formatIsoInTimezone(dep ?? '', programTimezone.value, String(locale.value), {
        dateStyle: 'medium',
        timeStyle: 'short',
    });
}

function bookingRowClass(row: Record<string, unknown>): string {
    return row.isCancelled === true || row.confirmation === 'expired' ? 'bg-grey-2 text-grey-9' : '';
}

function bookingRowName(row: Record<string, unknown>): string {
    return [row.contact_name ?? row.contact_email, row.departure].filter(Boolean).join(', ');
}

function onBookingRowClick(row: Record<string, unknown>): void {
    const bookingId = String(row.id ?? '').trim();
    if (bookingId.length === 0) {
        return;
    }
    bookingEditId.value = bookingId;
    bookingEditDialogOpen.value = true;
}
</script>
