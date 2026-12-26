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
                    v-if="syncHealth.showActivitySpinner"
                    color="primary"
                    size="md"
                />
                <q-icon
                    v-else
                    :name="syncHealth.toolbarIcon"
                    :color="connectionIconColor"
                    size="md"
                />
            </q-item-section>
            <q-item-section>
                <q-item-label class="text-subtitle2 text-weight-medium">
                    {{ syncHealth.activityLabel }}
                </q-item-label>
                <q-item-label caption>
                    {{ syncHealth.lastSyncedLabel }}
                </q-item-label>
                <q-item-label
                    v-if="syncHealth.downloadErrorAlert.length > 0"
                    caption
                    class="text-negative wrap-anywhere"
                >
                    {{ syncHealth.downloadErrorAlert }}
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

        <template v-if="visibleBlock !== null">
            <q-separator />
            <q-item class="bg-amber-1" role="status">
                <q-item-section avatar>
                    <q-icon name="sync_problem" color="orange-10" />
                </q-item-section>
                <q-item-section>
                    <q-item-label class="text-weight-medium">{{
                        t("sync.queueBlocked.title")
                    }}</q-item-label>
                    <q-item-label caption>{{ blockLabel }}</q-item-label>
                </q-item-section>
            </q-item>
        </template>

        <template v-else-if="hasOutboxCommitError">
            <q-separator />
            <q-item class="bg-red-1 text-negative">
                <q-item-section avatar>
                    <q-icon name="error_outline" color="negative" />
                </q-item-section>
                <q-item-section>
                    <q-item-label class="text-weight-medium">{{
                        t("sync.outboxCommitFailed")
                    }}</q-item-label>
                    <q-item-label caption class="text-negative">{{
                        outboxCommitError
                    }}</q-item-label>
                </q-item-section>
                <q-item-section side>
                    <q-btn
                        flat
                        dense
                        color="negative"
                        :label="t('common.dismiss')"
                        @click="emit('dismissOutboxCommitError')"
                    />
                </q-item-section>
            </q-item>
        </template>

        <template v-if="syncHealth.hasWaitingChanges && visibleBlock === null">
            <q-separator />
            <q-item
                v-if="syncHealth.stuckSinceLabel.length > 0"
                class="bg-amber-1"
                role="status"
            >
                <q-item-section avatar>
                    <q-icon name="sync_problem" color="orange-10" />
                </q-item-section>
                <q-item-section>
                    <q-item-label class="text-weight-medium">{{
                        t("sync.changesStuck.title")
                    }}</q-item-label>
                    <q-item-label caption>{{
                        t("sync.changesStuck.body", {
                            time: syncHealth.stuckSinceLabel,
                        })
                    }}</q-item-label>
                </q-item-section>
            </q-item>
            <q-item v-else class="bg-amber-1">
                <q-item-section avatar>
                    <q-icon name="cloud_upload" color="orange-10" />
                </q-item-section>
                <q-item-section class="text-weight-medium">
                    {{
                        syncHealth.waitsForNetwork
                            ? t("sync.changesWaitingForNetwork")
                            : t("sync.changesWaiting")
                    }}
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
import { formatLastSyncedAt, useSyncHealth } from "../composables/useSyncHealth";
import { useUploadNotices } from "../composables/useUploadNotices";

const props = defineProps<{
    outboxPendingCount: number;
    outboxCommitError: string;
    hasOutboxCommitError: boolean;
    connectionIconColor: string;
}>();

const emit = defineEmits<{
    dismissOutboxCommitError: [];
}>();

const { t, locale } = useI18n();
const syncHealth = useSyncHealth();
const { notices, visibleBlock, openList } = useUploadNotices();

const blockLabel = computed(() =>
    t("sync.queueBlocked.body", {
        time: formatLastSyncedAt(
            new Date(visibleBlock.value?.since ?? ""),
            locale.value,
        ),
    }),
);

type ActiveOperation = {
    key: string;
    icon: string;
    label: string;
};

const activeOperations = computed((): ActiveOperation[] => {
    const operations: ActiveOperation[] = [];

    if (syncHealth.connecting) {
        operations.push({
            key: "connecting",
            icon: "sync",
            label: t("sync.diagnosticsConnecting"),
        });
    }
    if (syncHealth.isDownloading) {
        operations.push({
            key: "downloading",
            icon: "cloud_download",
            label: t("sync.diagnosticsDownloading"),
        });
    }
    if (syncHealth.isUploading) {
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
        !syncHealth.hasSynced ||
        !syncHealth.connected ||
        !syncHealth.userScopeSynced ||
        !syncHealth.programScopeSynced ||
        syncHealth.hasWaitingChanges ||
        technicalErrors.value.length > 0,
);

const technicalErrors = computed(() =>
    [
        {
            label: t("sync.diagnosticsUploadError"),
            value: syncHealth.uploadError,
        },
        {
            label: t("sync.diagnosticsDownloadError"),
            value: syncHealth.downloadError,
        },
    ].filter((error) => error.value.length > 0),
);

const technicalRows = computed(() => [
    {
        label: t("sync.diagnosticsConnected"),
        value: syncHealth.formatBooleanLabel(syncHealth.connected),
    },
    {
        label: t("sync.diagnosticsHasSynced"),
        value: syncHealth.formatBooleanLabel(syncHealth.hasSynced),
    },
    {
        label: t("sync.diagnosticsQueuedWrites"),
        value: String(props.outboxPendingCount),
    },
]);
</script>
