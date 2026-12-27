import { computed, reactive } from "vue";
import { useI18n } from "vue-i18n";
import {
    areWaitingChangesStuck,
    deriveSyncHealth,
    findSyncAlert,
    isServerOutOfReach,
} from "../powersync/sync-health";
import { syncHealthSnapshot } from "../powersync/sync-health-state";
import { programLoadState } from "../powersync/program-load-state";
import {
    outboxCommitError,
    outboxPendingCount,
} from "../powersync/powersync-runtime-state";

/**
 * @param value
 * @param locale
 */
export function formatLastSyncedAt(
    value: Date | undefined,
    locale: string,
): string {
    if (value == null) {
        return "";
    }

    // eslint-disable-next-line no-restricted-syntax -- When this device synced: staff compare it with its own clock.
    return new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
    }).format(value);
}

export function useSyncHealth() {
    const { t, locale } = useI18n();

    const derived = computed(() =>
        deriveSyncHealth(syncHealthSnapshot.value, Date.now()),
    );

    const toolbarStatusLabel = computed(() =>
        t(derived.value.toolbarStatusKey),
    );

    const lastSyncedLabel = computed(() => {
        const lastSyncedTime = formatLastSyncedAt(
            syncHealthSnapshot.value.lastSyncedAt,
            locale.value,
        );

        if (lastSyncedTime.length === 0) {
            return t("sync.toolbarLastSyncedNever");
        }

        return t("sync.toolbarLastSynced", { time: lastSyncedTime });
    });

    const alertLabel = computed((): string => {
        const alert = findSyncAlert(syncHealthSnapshot.value, Date.now());

        if (alert === null) {
            return "";
        }

        return alert === "session"
            ? t("auth.sessionExpired")
            : t("sync.downloadFailed");
    });

    const hasWaitingChanges = computed(() => outboxPendingCount.value > 0);

    /** Since when the waiting changes cannot leave, once it is long enough to tell. */
    const stuckSinceLabel = computed(() => {
        const { troubleSinceMs } = syncHealthSnapshot.value;

        return hasWaitingChanges.value &&
            troubleSinceMs != null &&
            areWaitingChangesStuck(syncHealthSnapshot.value, Date.now())
            ? formatLastSyncedAt(new Date(troubleSinceMs), locale.value)
            : "";
    });

    const hasToolbarHealthAlert = computed(
        () =>
            derived.value.toolbarSeverity !== "none" ||
            alertLabel.value.length > 0 ||
            stuckSinceLabel.value.length > 0,
    );

    const toolbarIcon = computed(() => {
        if (outboxCommitError.value.length > 0 || hasToolbarHealthAlert.value) {
            return "cloud_upload";
        }

        return derived.value.toolbarIcon;
    });

    const snapshot = computed(() => syncHealthSnapshot.value);

    const isUploading = computed(() => snapshot.value.uploading);
    const isDownloading = computed(() => snapshot.value.downloading);
    const hasSynced = computed(() => snapshot.value.hasSynced);
    const connected = computed(() => snapshot.value.connected);
    const connecting = computed(() => snapshot.value.connecting);
    const userScopeSynced = computed(() => snapshot.value.userScopeHasSynced);
    const programScopeSynced = computed(
        () => programLoadState.value === "loaded",
    );
    const uploadError = computed(() => snapshot.value.uploadError);

    const showActivitySpinner = computed(
        () =>
            isUploading.value ||
            isDownloading.value ||
            connecting.value,
    );

    const hasSyncActivity = computed(
        () => isUploading.value || isDownloading.value,
    );

    const activityLabel = computed(() => toolbarStatusLabel.value);

    const formatBooleanLabel = (value: boolean): string =>
        value ? t("sync.diagnosticsYes") : t("sync.diagnosticsNo");

    return reactive({
        phase: computed(() => derived.value.phase),
        toolbarIcon,
        toolbarSeverity: computed(() => derived.value.toolbarSeverity),
        toolbarStatusLabel,
        lastSyncedLabel,
        hasToolbarHealthAlert,
        alertLabel,
        hasWaitingChanges,
        stuckSinceLabel,
        waitsForNetwork: computed(
            () =>
                derived.value.phase !== "connecting" &&
                isServerOutOfReach(syncHealthSnapshot.value),
        ),
        downloadError: computed(
            () => syncHealthSnapshot.value.downloadError,
        ),
        hasOutboxCommitError: computed(
            () => outboxCommitError.value.length > 0,
        ),
        isUploading,
        isDownloading,
        hasSynced,
        connected,
        connecting,
        userScopeSynced,
        programScopeSynced,
        uploadError,
        showActivitySpinner,
        hasSyncActivity,
        activityLabel,
        formatBooleanLabel,
    });
}
