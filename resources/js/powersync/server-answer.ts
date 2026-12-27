import { watch } from "vue";
import { fetchFromServer } from "../services/http.client";
import { isServerAnswerInDoubt } from "./sync-health";
import {
    publishSyncHealthSnapshot,
    syncHealthSnapshot,
} from "./sync-health-state";

/** The health route of Laravel: no session, no database. */
const HEALTH_URL = "/up";

/** As often as PowerSync tries again. */
const ASK_INTERVAL_MS = 5_000;

const ANSWER_TIMEOUT_MS = 10_000;

/** Whether anything answers, even with an error: the network is then there. */
async function doesServerAnswer(): Promise<boolean> {
    try {
        await fetchFromServer(HEALTH_URL, {
            method: "HEAD",
            cache: "no-store",
            signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
        });

        return true;
    } catch {
        return false;
    }
}

/**
 * Keeps `serverAnswers` right while the exchange is cut. For the browser, a sync service that is down behind its
 * proxy and a missing network are the same error: only the app server tells them apart. PowerSync does not ask it
 * on each attempt, because it keeps its credentials until they expire.
 *
 * @param signal stops asking
 */
export function watchServerAnswer(signal: AbortSignal): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latestRound = 0;

    async function ask(round: number): Promise<void> {
        const serverAnswers = await doesServerAnswer();
        if (round !== latestRound) {
            return;
        }

        if (syncHealthSnapshot.value.serverAnswers !== serverAnswers) {
            publishSyncHealthSnapshot({ serverAnswers });
        }

        // Then only the error of an earlier upload remains, which PowerSync keeps until the next one.
        const isSettled = serverAnswers && syncHealthSnapshot.value.connected;
        if (round === latestRound && !isSettled) {
            timer = setTimeout(() => void ask(round), ASK_INTERVAL_MS);
        }
    }

    function startRound([isInDoubt, wasCut]: readonly boolean[]): void {
        latestRound += 1;
        clearTimeout(timer);

        if (isInDoubt) {
            const round = latestRound;
            timer = setTimeout(() => void ask(round), wasCut ? 0 : ASK_INTERVAL_MS);
        }
    }

    const stop = watch(
        [
            () => isServerAnswerInDoubt(syncHealthSnapshot.value),
            () =>
                syncHealthSnapshot.value.downloadError.length > 0 ||
                syncHealthSnapshot.value.uploadError.length > 0,
            () => syncHealthSnapshot.value.connected,
        ],
        startRound,
        { immediate: true },
    );

    signal.addEventListener("abort", () => {
        stop();
        startRound([false]);
    });
}
