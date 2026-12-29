<template>
    <!-- The banner of Quasar is one alert with its button: only the text is read here. -->
    <AppAlertBanner v-if="failedLists.size > 0" variant="error" role="none">
        <div role="alert">
            <div class="text-weight-medium">{{ t('sync.listsFailed.title') }}</div>
            <div>{{ t('sync.listsFailed.hint') }}</div>
            <div>{{ t('sync.startFailed.keepDataHint') }}</div>
        </div>
        <template #action>
            <q-btn flat color="negative" class="min-h-11!" :label="t('sync.startFailed.reload')" @click="reloadApp" />
        </template>
    </AppAlertBanner>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../../powersync/app-powersync.runtime';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

/** Says, above every page, that lists of the local database could not load, or got no answer, so that no page has to. */
const { t } = useI18n();
const { failedLists } = getAppPowerSyncContext();

function reloadApp(): void {
    window.location.reload();
}
</script>
