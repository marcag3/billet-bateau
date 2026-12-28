<template>
    <q-btn
        v-if="authStore.isAuthenticated || authStore.canAccessProtectedRoute()"
        flat
        dense
        round
        class="min-h-11! min-w-11!"
        :icon="syncHealth.icon"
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
            v-else-if="syncHealth.changes !== null"
            floating
            rounded
            class="pointer-events-none top-0.5! right-0.5!"
            color="amber"
            text-color="black"
            label="↑"
        />
        <q-badge
            v-else-if="syncHealth.isSending || syncHealth.isReceiving"
            floating
            rounded
            class="pointer-events-none top-0.5! right-0.5!"
            color="amber"
            text-color="black"
            label="↕"
        />
        <q-menu
            anchor="bottom right"
            self="top right"
            transition-show="jump-down"
            transition-hide="jump-up"
        >
            <AppSyncDiagnosticsPanel />
        </q-menu>
    </q-btn>
    <AppUploadNoticesDialog />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useAuthStore } from "../store/auth.store";
import { useSyncHealth } from "../composables/useSyncHealth";
import { useUploadNotices } from "../composables/useUploadNotices";
import AppSyncDiagnosticsPanel from "./AppSyncDiagnosticsPanel.vue";
import AppUploadNoticesDialog from "./organisms/AppUploadNoticesDialog.vue";

const authStore = useAuthStore();
const { t } = useI18n();
const syncHealth = useSyncHealth();
const { notices } = useUploadNotices();

const showErrorBadge = computed(
    () => notices.value.length > 0 || syncHealth.tone === "error",
);

const toolbarLabel = computed(() =>
    [
        t("sync.toolbarTitle"),
        syncHealth.statusLabel,
        ...(notices.value.length > 0
            ? [
                  t(
                      "sync.notices.count",
                      { count: notices.value.length },
                      notices.value.length,
                  ),
              ]
            : []),
        ...(syncHealth.changes !== null ? [syncHealth.changes.label] : []),
        ...(syncHealth.alertLabel.length > 0 ? [t("sync.toolbarError")] : []),
    ].join(". "),
);
</script>
