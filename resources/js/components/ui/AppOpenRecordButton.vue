<template>
    <q-btn
        flat
        color="primary"
        icon-right="chevron_right"
        class="min-h-11!"
        :label="t('common.open')"
        :aria-label="t('common.openNamed', { name })"
    />
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';

defineProps<{
    /** What it opens, for a screen reader: the visible label is the same on every row. */
    name: string;
}>();

const { t } = useI18n();
</script>
