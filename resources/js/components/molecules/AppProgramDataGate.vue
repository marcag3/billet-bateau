<template>
    <q-page v-if="sync.isContentPending" class="p-4">
        <!-- The banner of Quasar is an alert: this region is read instead, also when the message replaces the loading. -->
        <div role="status">
            <AppAlertBanner v-if="missingHint !== null" variant="info" role="none">
                <div class="text-weight-medium">{{ t("sync.programMissing.title") }}</div>
                <div>{{ missingHint }}</div>
            </AppAlertBanner>
            <AppSyncLoadingBanner
                v-else
                role="none"
                :title="t(sync.contentLoadingTitleKey)"
                :hint="t(sync.contentLoadingHintKey)"
            />
        </div>
    </q-page>
    <slot v-else />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useSyncObstacle } from "../../composables/useSyncObstacle";
import { useSyncReadiness } from "../../composables/useSyncReadiness";
import { programLoadState } from "../../powersync/program-load-state";
import AppAlertBanner from "../ui/AppAlertBanner.vue";
import AppSyncLoadingBanner from "../ui/AppSyncLoadingBanner.vue";

/** Holds the pages of a program until its data are on the device: an empty list would be a false answer. */
defineSlots<{ default(): unknown }>();

const { t } = useI18n();
const sync = useSyncReadiness();
const obstacle = useSyncObstacle();

const missingHint = computed((): string | null => {
    if (programLoadState.value !== "missing" || obstacle.value === null) {
        return null;
    }

    return obstacle.value === "network"
        ? t("sync.programMissing.networkHint")
        : t("sync.programMissing.blockedHint");
});
</script>
