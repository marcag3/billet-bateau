<template>
    <q-btn
        v-if="authStore.isAuthenticated || authStore.canAccessProtectedRoute()"
        flat
        dense
        round
        class="min-h-11! min-w-11!"
        :icon="syncHealth.toolbarIcon"
        :aria-label="toolbarLabel"
    >
        <q-badge
            v-if="showErrorBadge"
            floating
            rounded
            class="pointer-events-none top-0.5! right-0.5!"
            color="negative"
            text-color="white"
            label="!"
        />
        <q-badge
            v-else-if="syncHealth.hasWaitingChanges"
            floating
            rounded
            class="pointer-events-none top-0.5! right-0.5!"
            color="amber"
            text-color="black"
            label="↑"
        />
        <q-badge
            v-else-if="syncHealth.hasSyncActivity"
            floating
            rounded
            class="pointer-events-none top-0.5! right-0.5!"
            color="amber"
            text-color="black"
            label="↕"
        />
        <q-badge
            v-else-if="syncHealth.toolbarSeverity === 'warning'"
            floating
            rounded
            class="pointer-events-none top-0.5! right-0.5!"
            color="amber"
            text-color="black"
            label="!"
        />

        <q-menu
            anchor="bottom right"
            self="top right"
            transition-show="jump-down"
            transition-hide="jump-up"
        >
            <AppSyncDiagnosticsPanel
                :outbox-pending-count="outboxPendingCount"
                :outbox-commit-error="outboxCommitError"
                :has-outbox-commit-error="hasOutboxCommitError"
                :connection-icon-color="connectionIconColor"
                @dismiss-outbox-commit-error="dismissOutboxCommitError"
            />
        </q-menu>
    </q-btn>
    <AppUploadNoticesDialog />
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { useAuthStore } from "../store/auth.store";
import { useSyncHealth } from "../composables/useSyncHealth";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { useUploadNotices } from "../composables/useUploadNotices";
import AppSyncDiagnosticsPanel from "./AppSyncDiagnosticsPanel.vue";
import AppUploadNoticesDialog from "./organisms/AppUploadNoticesDialog.vue";

const authStore = useAuthStore();
const { t } = useI18n();
const syncHealth = useSyncHealth();
const { notices, visibleBlock } = useUploadNotices();

const {
    outboxPendingCount,
    outboxCommitError,
    hasOutboxCommitError,
    dismissOutboxCommitError,
    refreshOutbox,
} = getAppPowerSyncContext().useAppPowerSyncOutbox();

const showErrorBadge = computed(
    () =>
        notices.value.length > 0 ||
        visibleBlock.value !== null ||
        hasOutboxCommitError.value ||
        syncHealth.toolbarSeverity === "error" ||
        syncHealth.downloadErrorAlert.length > 0 ||
        syncHealth.stuckSinceLabel.length > 0,
);

const waitingChangesLabels = computed((): string[] => {
    if (visibleBlock.value !== null) {
        return [t("sync.queueBlocked.title")];
    }
    if (syncHealth.stuckSinceLabel.length > 0) {
        return [t("sync.changesStuck.title")];
    }
    return syncHealth.hasWaitingChanges ? [t("sync.changesWaiting")] : [];
});

const toolbarLabel = computed(() =>
    [
        t("sync.toolbarTitle"),
        syncHealth.toolbarStatusLabel,
        ...(notices.value.length > 0
            ? [
                  t(
                      "sync.notices.count",
                      { count: notices.value.length },
                      notices.value.length,
                  ),
              ]
            : []),
        ...waitingChangesLabels.value,
        ...(syncHealth.downloadErrorAlert.length > 0 ||
        (hasOutboxCommitError.value && visibleBlock.value === null)
            ? [t("sync.toolbarError")]
            : []),
    ].join(". "),
);

const connectionIconColor = computed(() => {
    if (syncHealth.toolbarSeverity === "error") {
        return "negative";
    }
    if (syncHealth.toolbarSeverity === "warning") {
        return "orange-10";
    }
    if (syncHealth.phase === "live") {
        return "positive";
    }
    return "grey-7";
});

onMounted(() => {
    if (authStore.canAccessProtectedRoute()) {
        void refreshOutbox();
    }
});
</script>
