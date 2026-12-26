<template>
    <q-chip
        dense
        :icon="display.icon"
        :label="t(display.labelKey)"
        :style="{ backgroundColor: display.color }"
        text-color="white"
    />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { resolveTripDisplayStatus, TRIP_DISPLAY_STATUS } from '../../utilities/trip-display-status';

const props = defineProps<{
    /** Status of the departure, or null when the trip has none yet. */
    voyageStatus: string | null | undefined;
}>();

const { t } = useI18n();

const display = computed(() => TRIP_DISPLAY_STATUS[resolveTripDisplayStatus(props.voyageStatus)]);
</script>
