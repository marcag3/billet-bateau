<template>
    <section v-if="rows.length > 0" class="mt-6" :aria-labelledby="titleId">
        <h2 :id="titleId" class="text-h6 mt-0 mb-2">{{ t('retirement.title') }}</h2>
        <AppEntityList>
            <AppEntityListItem v-for="row in rows" :key="row.id" :title="row.name" :to="row.to" @open="emit('open', row.id)">
                <template #action>
                    <q-btn flat dense no-caps color="primary" icon="undo" class="min-h-11!" :label="t('retirement.putBack')"
                        :aria-label="t('common.actionNamed', { action: t('retirement.putBack'), name: row.name })"
                        @click="emit('putBack', row)" />
                </template>
            </AppEntityListItem>
        </AppEntityList>
    </section>
</template>

<script setup lang="ts">
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';
import type { RouteLocationRaw } from 'vue-router';
import AppEntityList from '../ui/AppEntityList.vue';
import AppEntityListItem from '../ui/AppEntityListItem.vue';

type RetiredRow = {
    id: string;
    name: string;
    /** The page of the record. Without it, the list emits `open`. */
    to?: RouteLocationRaw;
};

/** The boats or the guides that are retired, under those in service. It shows nothing when there is none. */
defineProps<{ rows: RetiredRow[] }>();

const emit = defineEmits<{
    open: [id: string];
    putBack: [row: RetiredRow];
}>();

const { t } = useI18n();
const titleId = useId();
</script>
