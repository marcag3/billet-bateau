import type { CommonPowerSyncDatabase } from "@powersync/common";
import { shallowRef } from "vue";

/**
 * The programs whose creation waits in the upload queue, or left it since the local database was opened: between
 * the two, their data are not here yet. Null until the queue is read.
 */
export const createdProgramIds = shallowRef<ReadonlySet<string> | null>(null);

/**
 * @param db
 * @param signal stops following the queue
 */
export function watchCreatedPrograms(
    db: CommonPowerSyncDatabase,
    signal: AbortSignal,
): void {
    signal.addEventListener("abort", () => {
        createdProgramIds.value = null;
    });

    db.watch(
        "SELECT data ->> '$.id' AS id FROM ps_crud WHERE data ->> '$.op' = 'PUT' AND data ->> '$.type' = 'programs'",
        [],
        {
            onResult: (result) => {
                if (signal.aborted) {
                    return;
                }

                const known = createdProgramIds.value ?? new Set<string>();
                const waiting = result.array.map((row) => String(row.id));
                // The queue changes with every write on the device: the same answer must redraw nothing.
                if (
                    createdProgramIds.value === null ||
                    waiting.some((id) => !known.has(id))
                ) {
                    createdProgramIds.value = new Set([...known, ...waiting]);
                }
            },
            onError: (error) => {
                console.error("The created programs could not be read:", error);
                // Without an answer, every program would wait.
                if (!signal.aborted) {
                    createdProgramIds.value ??= new Set();
                }
            },
        },
        { signal },
    );
}
