<template>
    <!-- Its rows are states and a button, which a list may not hold directly. -->
    <q-list
        dense
        bordered
        role="none"
        class="sync-panel"
        style="min-width: 280px; max-width: 320px"
    >
        <q-item class="q-pa-md">
            <q-item-section avatar>
                <q-spinner
                    v-if="syncHealth.isBusy"
                    color="primary"
                    size="md"
                />
                <q-icon
                    v-else
                    :name="syncHealth.icon"
                    :color="ICON_COLORS[syncHealth.tone]"
                    size="md"
                />
            </q-item-section>
            <q-item-section>
                <q-item-label class="text-subtitle2 text-weight-medium">
                    {{ syncHealth.statusLabel }}
                </q-item-label>
                <q-item-label caption>
                    {{ syncHealth.lastSyncedLabel }}
                </q-item-label>
                <q-item-label
                    v-if="syncHealth.alertLabel.length > 0"
                    caption
                    class="text-negative"
                >
                    {{ syncHealth.alertLabel }}
                </q-item-label>
            </q-item-section>
        </q-item>

        <q-item v-if="activeOperations.length > 0" class="q-pt-none">
            <q-item-section>
                <div class="row q-gutter-xs">
                    <q-chip
                        v-for="operation in activeOperations"
                        :key="operation.key"
                        dense
                        outline
                        color="primary"
                        :icon="operation.icon"
                        :label="operation.label"
                    />
                </div>
            </q-item-section>
        </q-item>

        <q-separator />

        <q-item class="q-py-sm">
            <q-item-section>
                <div class="row q-gutter-xs">
                    <q-chip
                        v-for="scope in scopeChips"
                        :key="scope.key"
                        dense
                        :outline="scope.synced"
                        :color="scope.synced ? 'positive' : 'warning'"
                        :icon="scope.icon"
                        :label="scope.label"
                    />
                </div>
            </q-item-section>
        </q-item>

        <template v-if="notices.length > 0">
            <q-separator />
            <q-item
                v-close-popup
                clickable
                role="button"
                class="bg-red-1 text-negative"
                @click="openList"
            >
                <q-item-section avatar>
                    <q-icon name="error_outline" color="negative" />
                </q-item-section>
                <q-item-section class="text-weight-medium">
                    {{
                        t(
                            "sync.notices.count",
                            { count: notices.length },
                            notices.length,
                        )
                    }}
                </q-item-section>
                <q-item-section side class="text-negative">
                    {{ t("sync.notices.view") }}
                </q-item-section>
            </q-item>
        </template>

        <template v-if="syncHealth.changes !== null">
            <q-separator />
            <q-item
                :class="
                    syncHealth.changes.tone === 'error'
                        ? 'bg-red-1 text-negative'
                        : 'bg-amber-1'
                "
                :role="syncHealth.changes.tone === 'waiting' ? undefined : 'status'"
            >
                <q-item-section avatar>
                    <q-icon v-bind="CHANGES_ICONS[syncHealth.changes.tone]" />
                </q-item-section>
                <q-item-section>
                    <q-item-label class="text-weight-medium">{{
                        syncHealth.changes.title
                    }}</q-item-label>
                    <q-item-label
                        v-if="syncHealth.changes.body.length > 0"
                        caption
                        :class="{
                            'text-negative': syncHealth.changes.tone === 'error',
                        }"
                        >{{ syncHealth.changes.body }}</q-item-label
                    >
                </q-item-section>
            </q-item>
        </template>

        <template v-if="showTechnicalDetails">
            <q-separator />
            <q-expansion-item
                dense
                expand-separator
                icon="tune"
                :label="t('sync.diagnosticsDetailsLabel')"
                header-class="text-caption text-grey-9"
            >
                <q-item v-for="row in technicalRows" :key="row.label">
                    <q-item-section>
                        <q-item-label caption>{{ row.label }}</q-item-label>
                    </q-item-section>
                    <q-item-section side>
                        <q-item-label>{{ row.value }}</q-item-label>
                    </q-item-section>
                </q-item>
                <q-item v-for="error in technicalErrors" :key="error.label">
                    <q-item-section>
                        <q-item-label caption>{{ error.label }}</q-item-label>
                        <q-item-label class="wrap-anywhere">{{
                            error.value
                        }}</q-item-label>
                    </q-item-section>
                </q-item>
            </q-expansion-item>
        </template>
    </q-list>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useSyncHealth } from "../composables/useSyncHealth";
import { useUploadNotices } from "../composables/useUploadNotices";

const ICON_COLORS = {
    good: "positive",
    neutral: "grey-7",
    error: "negative",
} as const;

const CHANGES_ICONS = {
    waiting: { name: "cloud_upload", color: "orange-10" },
    alert: { name: "sync_problem", color: "orange-10" },
    error: { name: "error_outline", color: "negative" },
} as const;

const { t } = useI18n();
const syncHealth = useSyncHealth();
const { notices, openList } = useUploadNotices();

type ActiveOperation = {
    key: string;
    icon: string;
    label: string;
};

const activeOperations = computed((): ActiveOperation[] => {
    const operations: ActiveOperation[] = [];

    if (syncHealth.isConnecting) {
        operations.push({
            key: "connecting",
            icon: "sync",
            label: t("sync.diagnosticsConnecting"),
        });
    }
    if (syncHealth.isReceiving) {
        operations.push({
            key: "downloading",
            icon: "cloud_download",
            label: t("sync.diagnosticsDownloading"),
        });
    }
    if (syncHealth.isSending) {
        operations.push({
            key: "uploading",
            icon: "cloud_upload",
            label: t("sync.diagnosticsUploading"),
        });
    }

    return operations;
});

type ScopeChip = {
    key: string;
    label: string;
    icon: string;
    synced: boolean;
};

const scopeChips = computed((): ScopeChip[] => [
    {
        key: "user",
        label: t("sync.diagnosticsUserScope"),
        icon: syncHealth.userScopeSynced ? "check_circle" : "schedule",
        synced: syncHealth.userScopeSynced,
    },
    {
        key: "program",
        label: t("sync.diagnosticsProgramScope"),
        icon: syncHealth.programScopeSynced ? "check_circle" : "schedule",
        synced: syncHealth.programScopeSynced,
    },
]);

const showTechnicalDetails = computed(
    () =>
        !syncHealth.details.hasSynced ||
        !syncHealth.details.isConnected ||
        !syncHealth.userScopeSynced ||
        !syncHealth.programScopeSynced ||
        syncHealth.details.waitingCount > 0 ||
        technicalErrors.value.length > 0,
);

const technicalErrors = computed(() =>
    [
        {
            label: t("sync.diagnosticsUploadError"),
            value: syncHealth.details.uploadError,
        },
        {
            label: t("sync.diagnosticsDownloadError"),
            value: syncHealth.details.downloadError,
        },
    ].filter((error) => error.value.length > 0),
);

const formatBoolean = (value: boolean): string =>
    value ? t("sync.diagnosticsYes") : t("sync.diagnosticsNo");

const technicalRows = computed(() => [
    {
        label: t("sync.diagnosticsConnected"),
        value: formatBoolean(syncHealth.details.isConnected),
    },
    {
        label: t("sync.diagnosticsHasSynced"),
        value: formatBoolean(syncHealth.details.hasSynced),
    },
    {
        label: t("sync.diagnosticsQueuedWrites"),
        value: String(syncHealth.details.waitingCount),
    },
]);
</script>
