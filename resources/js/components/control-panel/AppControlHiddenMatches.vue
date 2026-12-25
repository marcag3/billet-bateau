<template>
    <div class="column gap-3 full-width text-body2">
        <div class="row no-wrap items-center gap-2">
            <q-icon name="warning" size="sm" />
            {{ message }}
        </div>
        <div v-for="match in matches" :key="match.text" class="row items-center gap-x-3 gap-y-1">
            <div class="wrap-anywhere">
                {{ match.text }}
                <div v-if="match.onlyRow" class="text-weight-medium">{{ rowName(match.onlyRow) }}</div>
            </div>
            <AppOpenRecordButton
                v-if="match.onlyRow"
                :name="rowName(match.onlyRow)"
                @click="emit('open', match.onlyRow)"
            />
            <q-btn
                v-else
                outline
                color="primary"
                class="min-h-11!"
                :label="t('programsControlAdmin.showHiddenMatches', { count: match.count })"
                :aria-label="`${t('programsControlAdmin.showHiddenMatches', { count: match.count })}, ${match.text}`"
                @click="match.reveal()"
            />
        </div>
    </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { HiddenMatch } from '../../composables/useControlTableSearch';
import AppOpenRecordButton from '../ui/AppOpenRecordButton.vue';

defineProps<{
    message: string;
    matches: HiddenMatch[];
    rowName: (row: Record<string, unknown>) => string;
}>();

const emit = defineEmits<{
    open: [row: Record<string, unknown>];
}>();

const { t } = useI18n();
</script>
