<template>
    <!-- The banner of Quasar is an alert: this region is read instead, also when the message replaces the loading. -->
    <div role="status">
        <AppAlertBanner v-if="missingHint !== null" variant="info" role="none">
            <div class="text-weight-medium">{{ missingTitle }}</div>
            <div>{{ missingHint }}</div>
        </AppAlertBanner>
        <AppSyncLoadingBanner v-else role="none" :title="loadingTitle" :hint="loadingHint" />
    </div>
    <slot v-if="missingHint === null" />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useSyncObstacle } from "../../composables/useSyncObstacle";
import { useAuthStore } from "../../store/auth.store";
import AppAlertBanner from "../ui/AppAlertBanner.vue";
import AppSyncLoadingBanner from "../ui/AppSyncLoadingBanner.vue";

/** Stands for data that are not here yet: they are loading, or something keeps them from arriving. */
const props = defineProps<{
    loadingTitle: string;
    loadingHint: string;
    /** Whether the data never arrived on this device. Otherwise, they are only being read. */
    isMissing: boolean;
    missingTitle: string;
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
const authStore = useAuthStore();
const obstacle = useSyncObstacle();

const missingHint = computed((): string | null => {
    if (!props.isMissing) {
        return null;
    }
    // The header has no sync status then.
    if (authStore.requiresReauthentication) {
        return props.signInHint ?? t("sync.signInToLoad");
    }
    if (obstacle.value === null) {
        return null;
    }

    return obstacle.value === "network" ? props.networkHint : props.blockedHint;
});
</script>
