import { computed, reactive } from "vue";
import { useI18n } from "vue-i18n";
import { programLoadState } from "../powersync/program-load-state";
import { outboxPendingCount } from "../powersync/powersync-runtime-state";
import {
    syncFacts,
    syncState,
    syncView,
} from "../powersync/sync-health-state";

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

/** The sync state in the words of the person. Everything comes from `syncView`, except the technical details. */
export function useSyncHealth() {
    const { t, locale } = useI18n();

    const lastSyncedLabel = computed(() => {
        const time = formatLastSyncedAt(
            syncFacts.value.lastSyncedAt,
            locale.value,
        );

        return time.length === 0
            ? t("sync.toolbarLastSyncedNever")
            : t("sync.toolbarLastSynced", { time });
    });

    /** What the menu says of the changes that wait on this device. */
    const changes = computed(() => {
        const view = syncView.value.changes;

        return view === null
            ? null
            : {
                  tone: view.tone,
                  label: t(view.labelKey),
                  title: t(view.titleKey),
                  body:
                      view.bodyKey === null
                          ? ""
                          : t(view.bodyKey, {
                                time: formatLastSyncedAt(
                                    view.since ?? undefined,
                                    locale.value,
                                ),
                            }),
              };
    });

    const alertLabel = computed(() =>
        syncView.value.alertKey === null ? "" : t(syncView.value.alertKey),
    );

    const online = computed(() =>
        syncState.value.kind === "online" ? syncState.value : null,
    );
    const isSending = computed(() => online.value?.sending.kind === "sending");
    const isReceiving = computed(() => online.value?.reception === "receiving");
    const isConnecting = computed(
        () => online.value?.reception === "connecting",
    );

    return reactive({
        statusLabel: computed(() => t(syncView.value.statusKey)),
        icon: computed(() => syncView.value.icon),
        tone: computed(() => syncView.value.tone),
        asksToSignIn: computed(() => syncView.value.asksToSignIn),
        lastSyncedLabel,
        alertLabel,
        changes,
        isSending,
        isReceiving,
        isConnecting,
        isBusy: computed(
            () =>
                syncView.value.tone === "neutral" &&
                (isSending.value || isReceiving.value || isConnecting.value),
        ),
        userScopeSynced: computed(() => syncFacts.value.hasUserScopeSynced),
        programScopeSynced: computed(() => programLoadState.value === "loaded"),
        /** As PowerSync says it, for the technical details. */
        details: computed(() => ({
            isConnected: syncFacts.value.isConnected,
            hasSynced: syncFacts.value.hasSynced,
            waitingCount: outboxPendingCount.value,
            /* eslint-disable no-restricted-syntax -- These texts are for us. */
            uploadError: syncFacts.value.uploadError?.message ?? "",
            downloadError: syncFacts.value.downloadError?.message ?? "",
            /* eslint-enable no-restricted-syntax */
        })),
    });
}
