<template>
    <q-page v-if="sync.isContentPending" class="p-4">
        <AppSyncPendingNotice
            :loading-title="t(sync.contentLoadingTitleKey)"
            :loading-hint="t(sync.contentLoadingHintKey)"
            :is-missing="programLoadState === 'missing'"
            :missing-title="t('sync.programMissing.title')"
            :network-hint="t('sync.programMissing.networkHint')"
            :blocked-hint="t('sync.programMissing.blockedHint')"
        />
    </q-page>
    <slot v-else />
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useSyncReadiness } from "../../composables/useSyncReadiness";
import { programLoadState } from "../../powersync/program-load-state";
import AppSyncPendingNotice from "./AppSyncPendingNotice.vue";

/** Holds the pages of a program until its data are on the device: an empty list would be a false answer. */
defineSlots<{ default(): unknown }>();

const { t } = useI18n();
const sync = useSyncReadiness();
</script>
