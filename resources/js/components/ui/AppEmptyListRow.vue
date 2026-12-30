<template>
    <q-item v-if="rows?.length === 0 || isNotLoaded">
        <q-item-section>
            <q-item-label>{{ isNotLoaded ? t('common.notLoaded') : message }}</q-item-label>
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { failedLists } from '../../powersync/failed-lists';

const props = defineProps<{
    /** Null until they are loaded: nobody knows yet that the list is empty. */
    rows: readonly unknown[] | null;
    message: string;
}>();

const { t } = useI18n();

/** `AppFailedListsNotice` says above what to do. */
const isNotLoaded = computed(() => props.rows === null && failedLists.value.size > 0);
</script>
