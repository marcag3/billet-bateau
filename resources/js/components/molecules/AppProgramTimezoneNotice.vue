<template>
    <div v-if="isShown" class="row items-center no-wrap gap-1 mb-2 text-caption text-grey-9">
        <q-icon name="schedule" size="xs" />
        <span>{{ t('programsControl.timezoneNotice', { timezone: timezoneName(timezone, locale) }) }}</span>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { timezoneName } from '../../composables/useTimezoneOptions';
import { deviceClockDiffersFromProgram } from '../../utilities/program-timezone-datetime';

const props = defineProps<{
    timezone: string;
}>();

const { t, locale } = useI18n();

const isShown = computed(() => deviceClockDiffersFromProgram(props.timezone));
</script>
