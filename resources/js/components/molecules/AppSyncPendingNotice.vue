<template>
    <!-- The banner of Quasar is an alert: this region is read instead, also when the message replaces the loading. -->
    <div v-if="!isStuck" role="status">
        <AppAlertBanner v-if="missingHint !== null" variant="info" role="none">
            <component :is="isPageTitle ? 'h1' : 'div'" class="text-body2 text-weight-medium m-0!">{{ missingTitle }}</component>
            <div>{{ missingHint }}</div>
        </AppAlertBanner>
        <AppSyncLoadingBanner v-else role="none" :title="loadingTitle" :hint="loadingHint" />
    </div>
    <slot v-if="missingHint === null && !isStuck" />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useSyncObstacle } from "../../composables/useSyncObstacle";
import { getAppPowerSyncContext } from "../../powersync/app-powersync.runtime";
import { isDatabaseSilent } from "../../powersync/database-silence";
import AppAlertBanner from "../ui/AppAlertBanner.vue";
import AppSyncLoadingBanner from "../ui/AppSyncLoadingBanner.vue";

/** Stands for data that are not here yet: they are loading, or something keeps them from arriving. */
const props = defineProps<{
    loadingTitle: string;
    loadingHint: string;
    /** Whether the data never arrived on this device. Otherwise, they are only being read. */
    isMissing: boolean;
    missingTitle: string;
    /** Whether the page has no other title: a new page gives the focus to its own. */
    isPageTitle?: boolean;
    /** What to do when only the network is missing. */
    networkHint: string;
    /** What to do when the server answers, but the data do not come. */
    blockedHint: string;
    /** What to do once the session has expired. */
    signInHint?: string;
}>();

/** What to show under the loading, such as skeletons: hidden when nothing is on its way. */
defineSlots<{ default?(): unknown }>();

const { t } = useI18n();
const obstacle = useSyncObstacle();
const { failedLists } = getAppPowerSyncContext();

/**
 * What stands for data waits for one of these lists, and for the local database. Nothing is on its way then:
 * `AppFailedListsNotice` or `watchDatabaseSilence()` says it.
 */
const isStuck = computed(
    () =>
        isDatabaseSilent.value ||
        failedLists.value.has("programs") ||
        failedLists.value.has("program_user"),
);

const missingHint = computed((): string | null => {
    if (!props.isMissing) {
        return null;
    }

    switch (obstacle.value) {
        // The header has no sync status then.
        case "session":
            return props.signInHint ?? t("sync.signInToLoad");
        case "network":
            return props.networkHint;
        case "blocked":
            return props.blockedHint;
        default:
            return null;
    }
});
</script>
