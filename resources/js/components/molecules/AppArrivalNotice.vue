<template>
    <AppAlertBanner v-if="deadline !== null" variant="info" class="mb-0 text-left">
        <div class="text-weight-medium">{{ t('arrivalNotice.instruction') }}</div>
        <div>{{ t('arrivalNotice.deadline', deadline) }}</div>
    </AppAlertBanner>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { arrivalDeadline } from '../../utilities/arrival-deadline';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

const props = defineProps<{
    departureAt: string;
    timezone: string;
}>();

const { t, locale } = useI18n();

const deadline = computed(() =>
    arrivalDeadline(props.departureAt, props.timezone, String(locale.value)),
);
</script>
