/** Resolves once the work has ended, well or not, or after this time. */
function endOf(work: Promise<unknown>, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        const end = () => {
            clearTimeout(timer);
            resolve();
        };
        work.then(end, end);
    });
}

/**
 * Runs works one after the other, in the order of the calls. The next one also starts when a work fails, or when it
 * lasts longer than this: a write never ends when the local database closes under it.
 */
export function createTurnQueue(maxTurnMs: number) {
    let lastTurn = Promise.resolve();

    return function inTurn<T>(work: () => Promise<T>): Promise<T> {
        const result = lastTurn.then(work);
        lastTurn = lastTurn.then(() => endOf(result, maxTurnMs));

        return result;
    };
}
