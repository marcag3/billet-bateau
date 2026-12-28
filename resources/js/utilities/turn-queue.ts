/** Resolves once the work has ended, well or not, or after this time. */
export function endOf(work: Promise<unknown>, timeoutMs: number): Promise<void> {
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
function createTurnQueue(maxTurnMs: number) {
    let lastTurn = Promise.resolve();

    return function inTurn<T>(work: () => Promise<T>): Promise<T> {
        const result = lastTurn.then(work);
        lastTurn = lastTurn.then(() => endOf(result, maxTurnMs));

        return result;
    };
}

/**
 * The one queue of this device for whatever takes or frees seats: each work counts the seats that the last one left,
 * so the count and the write go in the same turn. A work that waits here for another turn blocks both.
 */
export const inSeatTurn = createTurnQueue(10_000);
