<template>
    <!-- A click on the header of a day selects this day. -->
    <div class="w-full text-center pb-1" @click.stop @mousedown.stop>
        <AppMoreActionsMenu :name="t('tripsCalendar.dayActions', { date: dayLabel })">
            <div role="group" :aria-label="t('tripsCalendar.applyTemplateDay')">
                <q-item-label header class="text-grey-9 pb-2!">
                    {{ t("tripsCalendar.applyTemplateDay") }}
                </q-item-label>
                <q-item v-for="templateDay in templateDays" :key="templateDay.id" clickable
                    @click="emit('apply', templateDay)">
                    <q-item-section avatar>
                        <q-icon name="event_note" />
                    </q-item-section>
                    <q-item-section>{{ templateDay.name }}</q-item-section>
                </q-item>
                <q-item v-if="templateDays?.length === 0">
                    <q-item-section class="text-grey-9 text-caption">
                        {{ t("tripsCalendar.applyTemplateDayNoTemplates") }}
                    </q-item-section>
                </q-item>
            </div>
            <q-separator />
            <q-item clickable :disable="!canClear" :class="canClear && 'text-negative'" @click="emit('clear')">
                <q-item-section avatar>
                    <q-icon name="delete_sweep" />
                </q-item-section>
                <q-item-section>
                    <q-item-label>{{ t("tripsCalendar.clearTrips") }}</q-item-label>
                    <q-item-label caption class="text-grey-9">{{ clearHint }}</q-item-label>
                </q-item-section>
            </q-item>
        </AppMoreActionsMenu>
    </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import AppMoreActionsMenu from "../ui/AppMoreActionsMenu.vue";
import type { TemplateDayOption } from "../../composables/useDayTripsActions";
import type { ClearableTrips } from "../../composables/useTripsCalendar";

const props = defineProps<{
    /** Names the menu, such as « jeudi 24 décembre ». */
    dayLabel: string;
    /** `null` while they load. */
    templateDays: TemplateDayOption[] | null;
    /** `null` while the bookings load. */
    clearableTrips: ClearableTrips | null;
}>();

const emit = defineEmits<{
    apply: [templateDay: TemplateDayOption];
    clear: [];
}>();

const { t } = useI18n();

const canClear = computed(() => (props.clearableTrips?.ids.length ?? 0) > 0);

const clearHint = computed(() => {
    if (props.clearableTrips == null) {
        return "";
    }
    const { ids, bookedCount } = props.clearableTrips;
    if (ids.length > 0) {
        return t("tripsCalendar.clearTripsCount", { count: ids.length }, ids.length);
    }
    return bookedCount > 0
        ? t("tripsCalendar.clearTripsAllBooked")
        : t("tripsCalendar.clearTripsNone");
});
</script>
