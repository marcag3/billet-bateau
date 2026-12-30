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
                <AppMultiSelect
                    v-model="selectedCheckInStates"
                    :dense="$q.screen.gt.xs"
                    :use-chips="false"
                    clearable
                    :label="t('programsControlAdmin.filterByCheckIn')"
                    :fixed-options="checkInFilterOptions"
                    style="min-width: 220px"
                />
            </template>

            <template #cell-contact_name="{ row }">
                {{ row.contact_name ?? '—' }}
            </template>

            <template #cell-contact_phone="{ row }">
                {{ row.contact_phone ?? '—' }}
            </template>

            <template #cell-checkIn="{ row }">
                <template v-if="row.isCheckedIn === undefined">—</template>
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
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQuasar } from 'quasar';
import { useRoute } from 'vue-router';
import { useChangeAnnouncement } from '../composables/useChangeAnnouncement';
import { useLiveQuery } from '../composables/useLiveQuery';
import { eq } from '@tanstack/db';
import type { QTableProps } from 'quasar';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { bookingsLeaving, ticketsLeaving, voyagesLeaving, type DepartureRange } from '../powersync/departure-queries';
import { liveQueryRows, rowsSoFar } from '../powersync/live-query-casts';
import type { PassengerOutput } from '../powersync/passengers.collection';
import { useBookingAdminCrud } from '../composables/useBookingAdminCrud';
import { useCurrentTime } from '../composables/useCurrentTime';
import { useCancellationDialogs } from '../composables/useCancellationDialogs';
import { formatIsoInTimezone, programDayRange, toIsoOrNull } from '../utilities/program-timezone-datetime';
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
import AppMultiSelect from '../components/molecules/AppMultiSelect.vue';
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
    /** Null until the tickets are loaded. */
    ticketCount: number | null;
    /** Undefined until the passengers are loaded. */
    isCheckedIn: boolean | undefined;
    /** Null until the passengers are loaded. */
    boardedCount: number | null;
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
const { saveAndAnnounce } = useChangeAnnouncement();
const $q = useQuasar();
const route = useRoute();
const { confirmCancelBooking: openCancelBookingDialog } = useCancellationDialogs();
const { cancelBooking } = useBookingAdminCrud();
const showCancelledBookings = ref(false);
const selectedCheckInStates = ref<string[]>([]);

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

/** Opening the page reads the chosen day only: a phone takes seconds to read a season. */
const searchText = ref('');
/** Once a search finds nothing to show on the day, and until staff clear it. */
const isSearchingEveryDate = ref(false);
/** Null for every date. */
const shownDay = computed((): DepartureRange | null =>
    showAllDates.value || isSearchingEveryDate.value ? null : programDayRange(selectedDateYmd.value, programTimezone.value),
);

const program = useProgram(activeProgramIdRef);
const bookingQuestions = computed(() => parseProgramBookingQuestions(program.value?.booking_questions));

const { data: bookingsRaw } = useLiveQuery(
    (qb) => {
        const bookingsCol = powersync.collections.bookings.value;
        const tripsCol = powersync.collections.trips.value;
        const pid = activeProgramIdRef.value.trim();
        if (!bookingsCol || !tripsCol || pid.length === 0) {
            return undefined;
        }
        const bookingsOfProgram =
            shownDay.value === null
                ? // With those that have no trip, whatever the reason. The columns are the same.
                  (qb
                      .from({ booking: bookingsCol })
                      .leftJoin({ trip: tripsCol }, ({ booking, trip }) => eq(booking.trip_id, trip.id))
                      .where(({ booking }) => eq(booking.program_id, pid)) as unknown as ReturnType<typeof bookingsLeaving>)
                : bookingsLeaving(qb, { trips: tripsCol, bookings: bookingsCol }, pid, shownDay.value);
        return bookingsOfProgram.select(({ booking, trip }) => ({
            id: booking.id,
            contact_name: booking.contact_name,
            contact_email: booking.contact_email,
            contact_phone: booking.contact_phone,
            trip_id: booking.trip_id,
            tripDepartureAt: trip.scheduled_departure_at,
            deleted_at: booking.deleted_at,
            confirmation_expires_at: booking.confirmation_expires_at,
        }));
    },
    [powersync.collections.bookings, powersync.collections.trips, activeProgramIdRef, shownDay],
);

const { data: voyagesRaw } = useLiveQuery(
    (qb) => {
        const trips = powersync.collections.trips.value;
        const voyages = powersync.collections.voyages.value;
        const pid = activeProgramIdRef.value.trim();
        return trips && voyages && pid.length > 0
            ? voyagesLeaving(qb, { trips, voyages }, pid, shownDay.value ?? {}).select(({ voyage }) => ({
                  id: voyage.id,
                  trip_id: voyage.trip_id,
                  status: voyage.status,
              }))
            : undefined;
    },
    [powersync.collections.trips, powersync.collections.voyages, activeProgramIdRef, shownDay],
);

const voyageByTripId = computed(() => {
    const voyages = liveQueryRows<{ id: string; trip_id: string | null; status: string | null }>(voyagesRaw.value);
    return voyages && currentVoyageByTripId(voyages);
});

const { data: ticketsRaw } = useLiveQuery(
    (qb) => {
        const booking_tickets = powersync.collections.booking_tickets.value;
        const bookings = powersync.collections.bookings.value;
        const trips = powersync.collections.trips.value;
        const pid = activeProgramIdRef.value.trim();
        if (!booking_tickets || !bookings || !trips || pid.length === 0) {
            return undefined;
        }
        const tickets =
            shownDay.value === null
                ? qb
                      .from({ ticket: booking_tickets })
                      .innerJoin({ booking: bookings }, ({ ticket, booking }) => eq(ticket.booking_id, booking.id))
                      .where(({ booking }) => eq(booking.program_id, pid))
                : ticketsLeaving(qb, { trips, bookings, booking_tickets }, pid, shownDay.value);
        return tickets.select(({ ticket, booking }) => ({
            bookingId: booking.id,
            ticketId: ticket.id,
            custom_fields: ticket.custom_fields,
        }));
    },
    [
        powersync.collections.booking_tickets,
        powersync.collections.bookings,
        powersync.collections.trips,
        activeProgramIdRef,
        shownDay,
    ],
);

const { data: passengersRaw } = useLiveQuery(
    (qb) => {
        const passengersCol = powersync.collections.passengers.value;
        const bookings = powersync.collections.bookings.value;
        const trips = powersync.collections.trips.value;
        const pid = activeProgramIdRef.value.trim();
        if (!passengersCol || !bookings || !trips || pid.length === 0) {
            return undefined;
        }
        const passengers =
            shownDay.value === null
                ? qb.from({ passenger: passengersCol })
                : // By their booking: they may be on board another departure.
                  bookingsLeaving(qb, { trips, bookings }, pid, shownDay.value).innerJoin(
                      { passenger: passengersCol },
                      ({ booking, passenger }) => eq(booking.id, passenger.booking_id),
                  );
        return passengers.select(({ passenger }) => ({
            id: passenger.id,
            booking_id: passenger.booking_id,
            booking_ticket_id: passenger.booking_ticket_id,
        }));
    },
    [
        powersync.collections.passengers,
        powersync.collections.bookings,
        powersync.collections.trips,
        activeProgramIdRef,
        shownDay,
    ],
);

const boardedCountByBookingId = computed(() => {
    const map = new Map<string, number>();
    const passengers = liveQueryRows<Pick<PassengerOutput, 'id' | 'booking_id' | 'booking_ticket_id'>>(passengersRaw.value);
    if (passengers === null) {
        return null;
    }
    for (const { booking_id: bookingId } of boardedPeople(passengers)) {
        if (bookingId != null) {
            map.set(bookingId, (map.get(bookingId) ?? 0) + 1);
        }
    }
    return map;
});

type BookingTicketRow = { bookingId: string; custom_fields: unknown };

const ticketCountByBookingId = computed(() => {
    const map = new Map<string, number>();
    const tickets = liveQueryRows<BookingTicketRow>(ticketsRaw.value);
    if (tickets === null) {
        return null;
    }
    for (const row of tickets) {
        const id = String(row.bookingId ?? '').trim();
        if (id.length === 0) {
            continue;
        }
        map.set(id, (map.get(id) ?? 0) + 1);
    }
    return map;
});

/** The answers of a booking show as « — » while they load. */
const customAnswersByBookingId = computed(() => {
    const map = new Map<string, Record<string, string>>();
    for (const row of rowsSoFar(liveQueryRows<BookingTicketRow>(ticketsRaw.value))) {
        const id = String(row.bookingId ?? '').trim();
        if (id.length === 0 || map.has(id)) {
            continue;
        }
        map.set(id, parseBookingTicketCustomFields(row.custom_fields));
    }
    return map;
});

function cancelBlockOf(booking: Pick<BookingTableRow, 'id' | 'trip_id' | 'deleted_at'>): string | null | undefined {
    const voyages = voyageByTripId.value;
    const ticketCounts = ticketCountByBookingId.value;
    const boardedCounts = boardedCountByBookingId.value;
    if (voyages === null || ticketCounts === null || boardedCounts === null) {
        return undefined;
    }
    const situation = {
        booking,
        voyage: voyages.get(String(booking.trip_id)) ?? null,
        ticketCount: ticketCounts.get(booking.id) ?? 0,
        passengerCount: boardedCounts.get(booking.id) ?? 0,
    };
    return bookingActionBlock(situation, 'cancel');
}

/** Null until they are loaded, with the passengers when they decide which bookings show. */
const bookings = computed((): BookingTableRow[] | null => {
    const boardedCounts = boardedCountByBookingId.value;
    const ticketCounts = ticketCountByBookingId.value;
    const rows = liveQueryRows<Omit<BookingTableRow, 'isCancelled' | 'ticketCount' | 'isCheckedIn' | 'boardedCount' | 'confirmation' | 'customAnswers' | 'cancelBlock' | 'departureAt' | 'departure'>>(bookingsRaw.value);
    return boardedCounts === null && selectedCheckInStates.value.length > 0 ? null : rows && rows
        .map((row) => ({
            ...row,
            departureAt: toIsoOrNull(row.tripDepartureAt),
            departure: departureLabel(toIsoOrNull(row.tripDepartureAt)),
            isCancelled: isBookingCancelled(row.deleted_at),
            ticketCount: ticketCounts && (ticketCounts.get(String(row.id)) ?? 0),
            isCheckedIn: boardedCounts?.has(String(row.id)),
            boardedCount: boardedCounts && (boardedCounts.get(String(row.id)) ?? 0),
            confirmation: bookingConfirmationState(row.confirmation_expires_at, nowMs.value),
            customAnswers: customAnswersByBookingId.value.get(String(row.id)) ?? {},
            cancelBlock: cancelBlockOf(row),
        }));
});

const { tableRows, hiddenMatches, noDataLabel } = useControlTableSearch<BookingTableRow>({
    searchText,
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

watch([searchText, tableRows], ([text, shown]) => {
    if (text.trim().length === 0) {
        isSearchingEveryDate.value = false;
    } else if (shown?.length === 0) {
        isSearchingEveryDate.value = true;
    }
});

/** Bookings that were not confirmed in time only count whoever boarded anyway. Null until the rows are loaded. */
const totalFilteredTickets = computed((): number | null =>
    tableRows.value && tableRows.value.reduce((sum: number | null, row) => {
        const count = row.confirmation === 'expired' ? row.boardedCount : row.ticketCount;
        return sum === null || count === null ? null : sum + count;
    }, 0),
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
            format: (count: number | null) => String(count ?? '—'),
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
        // The button shows once the tickets are loaded.
        ticketCount: row.ticketCount ?? 0,
        departure: row.departure,
        onOk: async (announced) => {
            await saveAndAnnounce(() => cancelBooking(String(row.id), announced), {
                kind: 'cancelled',
                done: t('programsControlAdmin.bookingCancelled'),
                errorGeneric: t('programsControl.errorGeneric'),
            });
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
