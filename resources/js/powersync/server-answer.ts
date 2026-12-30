import { watch } from "vue";
import { isGatewayStatus, probeServer, requestErrorStatus, ServerUnreachableError } from "../services/http.client";
import { needsServerAnswer, type SyncFacts } from "./sync-health";
import { hasConnectionFailed, recordSyncFacts, syncFacts } from "./sync-health-state";

/** As often as PowerSync tries again. */
const ASK_INTERVAL_MS = 5_000;

const ANSWER_TIMEOUT_MS = 10_000;

/**
 * Whether the app server answers, even with an error, or only its proxy: the network is then there. The login page of a
 * Wi-Fi is no network for the app.
 */
async function askServer(): Promise<NonNullable<SyncFacts["serverAnswers"]>> {
    try {
        await probeServer(ANSWER_TIMEOUT_MS);

        return true;
    } catch (error) {
        if (error instanceof ServerUnreachableError) {
            return false;
        }

        return isGatewayStatus(requestErrorStatus(error) ?? 0) ? "gateway" : true;
    }
}

/**
 * Keeps `serverAnswers` right while the exchange is cut. For the browser, a sync service that is down behind its
 * proxy and a missing network are the same error: only the app server tells them apart. PowerSync does not ask it
 * on each attempt, because it keeps its credentials until they expire.
 *
 * PowerSync only sends again what failed once its own service is back: until then, each answer of the app server
 * sends the changes that wait. It connects again too, if PowerSync gave up.
 *
 * @param requestUpload
 * @param reconnect
 * @param signal stops asking
 */
export function watchServerAnswer(
    requestUpload: () => void,
    reconnect: () => void,
    signal: AbortSignal,
): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latestRound = 0;

    function hasUploadToRequest(): boolean {
        const { waitingSinceMs, isConnected, isUploading } = syncFacts.value;

        return waitingSinceMs !== null && !isConnected && !isUploading;
    }

    async function ask(round: number): Promise<void> {
        const serverAnswers = await askServer();
        if (round !== latestRound) {
            return;
        }

        if (syncFacts.value.serverAnswers !== serverAnswers) {
            recordSyncFacts({ serverAnswers });
        }
        if (serverAnswers && hasConnectionFailed()) {
            reconnect();
        }
        if (serverAnswers && hasUploadToRequest()) {
            requestUpload();
        }

        // Then only the error of an earlier upload remains, which PowerSync keeps until the next one.
        const isSettled = serverAnswers && syncFacts.value.isConnected;
        if (round === latestRound && !isSettled) {
            timer = setTimeout(() => void ask(round), ASK_INTERVAL_MS);
        }
    }

    function startRound([isNeeded, wasCut]: readonly boolean[]): void {
        latestRound += 1;
        clearTimeout(timer);

        if (isNeeded) {
            const round = latestRound;
            timer = setTimeout(() => void ask(round), wasCut ? 0 : ASK_INTERVAL_MS);
        }
    }

    const stop = watch(
        [
            () => needsServerAnswer(syncFacts.value),
            () =>
                syncFacts.value.downloadError !== null ||
                syncFacts.value.uploadError !== null,
            () => syncFacts.value.isConnected,
        ],
        startRound,
        { immediate: true },
    );

    signal.addEventListener("abort", () => {
        stop();
        startRound([false]);
    });
}
