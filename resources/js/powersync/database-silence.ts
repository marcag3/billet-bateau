import type { DBAdapter } from "@powersync/common";
import type { PowerSyncDatabase } from "@powersync/web";
import { Notify } from "quasar";
import { ref } from "vue";
import { i18n } from "../utilities/i18n";
import { collectionKeys } from "./collection-factories";
import { recordListLoad } from "./failed-lists";
import { collectionRefs } from "./powersync-runtime-state";
import { reportPowerSyncError } from "./sentry-report";

/**
 * A false alarm is worse than a late one. With 28,800 rows and half a processor core, on a page slowed 6 times, a
 * change waited 9 seconds at most during the first sync, and a list 13 seconds at the start of the app.
 */
export const SILENCE_LIMIT_S = 30;

/** Whether the local database answers nothing at all, though the app waits for it. */
export const isDatabaseSilent = ref(false);

/** A database that is stuck stays so: one report for each load of the app. */
let isReported = false;

/**
 * Says that a change may be lost, never that it is: it is still saved if the database answers. Over the dialogs, which
 * hide the top of the page.
 */
function announceSilence(): () => void {
    return Notify.create({
        type: "warning",
        timeout: 0,
        multiLine: true,
        message: i18n.global.t("sync.databaseSilent.title"),
        caption: `${i18n.global.t("sync.databaseSilent.hint")} ${i18n.global.t("sync.startFailed.keepDataHint")}`,
        actions: [
            {
                label: i18n.global.t("sync.startFailed.reload"),
                color: "dark",
                class: "min-h-11!",
                handler: () => window.location.reload(),
            },
        ],
    });
}

/**
 * Notices that the local database no longer answers, as when another tab keeps it: everything that this tab reads or
 * writes goes through its two locks. It answers when it gives a lock, and when the work ends: it is then only slow.
 *
 * It counts seconds on screen rather than the time of the clock, which jumps when the device wakes up.
 *
 * @param db
 * @param signal stops when the database closes: what still waits may then never end
 */
export function watchDatabaseSilence(db: PowerSyncDatabase, signal: AbortSignal): void {
    const { database } = db;
    let waitingCount = 0;
    let silentSeconds = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    let dismiss: (() => void) | null = null;

    function countSecond(): void {
        if (document.hidden) {
            return;
        }
        // What waited gave up, and only an answer ends the silence.
        if (waitingCount === 0) {
            database.readLock(async () => undefined).catch(() => undefined);
        }
        silentSeconds += 1;
        if (silentSeconds < SILENCE_LIMIT_S) {
            return;
        }

        const loading = collectionKeys.filter((name) => collectionRefs[name].value?.status === "loading");
        loading.forEach((name) => recordListLoad(name, true));
        if (isDatabaseSilent.value) {
            return;
        }
        isDatabaseSilent.value = true;
        // Even when `AppFailedListsNotice` speaks for the lists: a change may wait with them.
        dismiss = announceSilence();
        if (!isReported) {
            isReported = true;
            reportPowerSyncError("The local database no longer answers", "", { waitingCount, loading });
        }
    }

    function endSilence(): void {
        silentSeconds = 0;
        isDatabaseSilent.value = false;
        dismiss?.();
        dismiss = null;
        if (waitingCount === 0) {
            clearInterval(timer);
            timer = undefined;
        }
    }

    function hear(): void {
        if (!signal.aborted) {
            endSilence();
        }
    }

    function heard(lock: DBAdapter["readLock"]): DBAdapter["readLock"] {
        return async (work, options) => {
            let hasStarted = false;
            waitingCount += 1;
            if (!signal.aborted) {
                timer ??= setInterval(countSecond, 1_000);
            }
            try {
                return await lock((tx) => {
                    hasStarted = true;
                    hear();

                    return work(tx);
                }, options);
            } finally {
                waitingCount -= 1;
                // PowerSync gives up after 2 minutes without the lock: this error says nothing of the database.
                if (hasStarted) {
                    hear();
                }
            }
        };
    }

    database.readLock = heard(database.readLock.bind(database));
    database.writeLock = heard(database.writeLock.bind(database));

    signal.addEventListener("abort", () => {
        endSilence();
        clearInterval(timer);
    });
}
