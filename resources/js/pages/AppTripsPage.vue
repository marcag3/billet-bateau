<template>
    <AppEntityIndexPageLayout fill-height>
        <template #header>
            <AppPageHeader :title="t('tripsCalendar.title')">
                <template #actions>
                    <q-btn color="primary" icon="add" :label="t('tripsList.addTrip')"
                        @click="tripModalRef?.openCreateModal()" />
                </template>
            </AppPageHeader>
        </template>

        <div class="row items-center mb-2 gap-1 pb-2 border-b border-black/12">
            <template v-if="tripsViewMode !== 'list'">
                <q-btn flat round dense icon="chevron_left" :aria-label="t('tripsCalendar.prev')"
                    :disable="!canCalendarPrev" @click="calendarPrev" />
                <q-btn flat dense no-caps :label="t('tripsCalendar.goToday')" @click="calendarToday" />
                <q-btn flat round dense icon="chevron_right" :aria-label="t('tripsCalendar.next')"
                    :disable="!canCalendarNext" @click="calendarNext" />
                <div class="col text-center text-subtitle1 leading-tight! text-weight-medium">
                    {{ calendarTitle }}
                </div>
            </template>
            <div v-else class="col" />
            <q-btn-toggle v-model="tripsViewMode" no-caps unelevated toggle-color="primary" color="grey-3"
                text-color="grey-8" class="max-sm:w-full" :spread="$q.screen.lt.sm" :options="viewToggleOptions" />
        </div>

        <AppProgramTimezoneNotice :timezone="programTimezone" />

        <AppEntityList v-if="tripsViewMode === 'list'">
            <AppEmptyListRow :show="areTripsReady && trips.length === 0" :message="t('tripsList.empty')" />
            <AppEntityListItem
                v-for="tr in trips"
                :key="String(tr.id)"
                :title="productDisplayName(tr)"
                :caption="tripSummary(tr)"
                no-delete
                @open="tripModalRef?.openEditModal(String(tr.id))"
            >
                <template v-if="isCancelledTrip(tr)" #status>
                    <AppTripStatusChip voyage-status="cancelled" class="m-0!" />
                </template>
                <template v-if="tripListProductImageUrl(tr).length > 0" #avatar>
                    <q-avatar rounded size="48px">
                        <q-img :src="tripListProductImageUrl(tr)" ratio="1" fit="cover" :alt="t('productsList.image')" />
                    </q-avatar>
                </template>
            </AppEntityListItem>
        </AppEntityList>

        <div v-if="tripsViewMode === 'day' || tripsViewMode === 'week'" class="relative flex-1 min-h-[28rem]">
            <AppDayCalendar v-model="selectedDateStr" class="absolute! inset-0" :label="t('tripsCalendar.title')"
                :period-key="gridPeriodKey" :opening-time="gridOpeningTime" :now="todayYmd" :view="tripsViewMode"
                :weekdays="calendarWeekdays" @click-time="createTripAt">
                <template #column-header-after="{ scope }">
                    <AppTripsCalendarDayHeaderActions v-if="isInProgram(scope.timestamp.date)"
                        :day-label="dayLabel(scope.timestamp.date)" :template-days="templateDayMenuOptions"
                        :clearable-trips="clearableTrips(scope.timestamp.date)"
                        @apply="applyTemplateDay($event, scope.timestamp.date)"
                        @clear="confirmClearDay(scope.timestamp.date, clearableTrips(scope.timestamp.date))" />
                </template>
                <template #day-body="{ scope }">
                    <div v-for="ev in eventsForDay(scope.timestamp.date)" :key="ev.id"
                        class="pointer-events-auto overflow-hidden flex flex-col no-wrap"
                        :title="ev.title" :style="eventPositionStyle(scope, ev)">
                        <AppTripsCalendarEvent :event="ev" :is-narrow="tripsViewMode === 'week'"
                            :height-px="parseFloat(eventPositionStyle(scope, ev).height)"
                            @click.stop="tripModalRef?.openEditModal(ev.id)" />
                    </div>
                </template>
            </AppDayCalendar>
        </div>

        <div v-if="tripsViewMode === 'month'" class="min-h-[32rem]">
            <QCalendarMonth role="region" :aria-label="t('tripsCalendar.title')" v-model="selectedDateStr" :now="todayYmd" bordered :locale="dateLocale"
                :weekdays="calendarWeekdays" :use-navigation="false" class="rounded overflow-hidden [&_.q-calendar-month\_\_day]:cursor-pointer [&_.q-calendar-month\_\_day.disabled]:cursor-default"
                @click-day="onMonthCalendarClickDay">
                <template #day="{ scope }">
                    <div v-if="!scope.outside" class="min-h-12 max-h-[6.5rem] overflow-auto column no-wrap gap-1 p-1">
                        <q-btn v-for="ev in eventsForDay(scope.timestamp.date)" :key="ev.id" dense no-caps size="sm"
                            outline v-bind="tripEventLook(ev.isCancelled)" class="text-[0.7rem] full-width text-left"
                            @click.stop="tripModalRef?.openEditModal(ev.id)">
                            <span class="ellipsis block">
                                <AppTripCancelledIcon v-if="ev.isCancelled" />{{ ev.title }}
                            </span>
                        </q-btn>
                    </div>
                </template>
            </QCalendarMonth>
        </div>
        <AppTripUpsertModal ref="tripModalRef" route-name="trips" :trips="programTrips" :are-trips-ready="areTripsReady" />
    </AppEntityIndexPageLayout>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { QCalendarMonth } from "@quasar/quasar-ui-qcalendar";
import AppEntityIndexPageLayout from "../layouts/AppEntityIndexPageLayout.vue";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppEntityList from "../components/ui/AppEntityList.vue";
import AppEntityListItem from "../components/ui/AppEntityListItem.vue";
import AppEmptyListRow from "../components/ui/AppEmptyListRow.vue";
import AppDayCalendar from "../components/molecules/AppDayCalendar.vue";
import AppProgramTimezoneNotice from "../components/molecules/AppProgramTimezoneNotice.vue";
import AppTripUpsertModal from "../components/organisms/AppTripUpsertModal.vue";
import AppTripsCalendarEvent from "../components/molecules/AppTripsCalendarEvent.vue";
import AppTripsCalendarDayHeaderActions from "../components/molecules/AppTripsCalendarDayHeaderActions.vue";
import AppTripCancelledIcon from "../components/ui/AppTripCancelledIcon.vue";
import AppTripStatusChip from "../components/ui/AppTripStatusChip.vue";
import { tripEventLook } from "../utilities/trip-display-status";
import { useDayTripsActions } from "../composables/useDayTripsActions";
import { useTripsCalendar } from "../composables/useTripsCalendar";

const tripModalRef = ref<InstanceType<typeof AppTripUpsertModal> | null>(null);

const {
    t,
    programId,
    programTrips,
    areTripsReady,
    trips,
    templateDayMenuOptions,
    dateLocale,
    calendarWeekdays,
    tripsViewMode,
    selectedDateStr,
    todayYmd,
    programTimezone,
    viewToggleOptions,
    calendarTitle,
    canCalendarPrev,
    canCalendarNext,
    calendarPrev,
    calendarNext,
    calendarToday,
    productDisplayName,
    tripListProductImageUrl,
    tripSummary,
    isCancelledTrip,
    eventsForDay,
    eventPositionStyle,
    isInProgram,
    clearableTrips,
    dayLabel,
    gridPeriodKey,
    gridOpeningTime,
    onMonthCalendarClickDay,
} = useTripsCalendar();

const { applyTemplateDay, confirmClearDay } = useDayTripsActions({
    programId,
    timezone: programTimezone,
    dateLocale,
    dayLabel,
});

function createTripAt({ date, time }: { date: string; time: string }): void {
    if (isInProgram(date)) {
        tripModalRef.value?.openCreateModal({ departureDate: date, departureTime: time });
    }
}
</script>
