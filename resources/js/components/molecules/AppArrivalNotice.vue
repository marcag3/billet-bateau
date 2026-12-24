<template>
    <AppAlertBanner v-if="deadline.length > 0" variant="info" class="mb-0 text-left">
        <div class="text-weight-medium">{{ t('arrivalNotice.instruction') }}</div>
        <div>{{ t('arrivalNotice.deadline', { time: deadline }) }}</div>
    </AppAlertBanner>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatArrivalDeadline } from '../../utilities/arrival-deadline';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

const props = defineProps<{
    departureAt: string;
    timezone: string;
}>();

const { t, locale } = useI18n();

const deadline = computed(() =>
    formatArrivalDeadline(props.departureAt, props.timezone, String(locale.value)),
);
</script>
