import {
    UpdateType,
    type CommonPowerSyncDatabase,
    type CrudEntry,
    type CrudTransaction,
    type PowerSyncBackendConnector,
} from "@powersync/common";
import { credentials, upload } from "../routes/api/powersync";
import { requestJson } from "./http.client";
import { toAppServerSyncError } from "../powersync/sync-error";
import { recordUploadNotices } from "../powersync/upload-notices";
import {
    clearUploadBlock,
    recordUploadFailure,
} from "../powersync/upload-queue-block";
import { parseUploadResults } from "../powersync/upload-results";
import { toIsoOrNull } from "../utilities/program-timezone-datetime";

/**
 * The departure or arrival time that this change undoes or corrects, as this device knew it: the server keeps
 * one that another device recorded meanwhile. A first departure or arrival comes with its status, and replaces
 * nothing.
 */
function timesBeforeChange({ table, opData, previousValues }: CrudEntry): Record<string, string | null> {
    if (table !== "voyages") {
        return {};
    }

    return Object.fromEntries(
        ["started_at", "arrived_at"].flatMap((column) => {
            const value = opData?.[column];
            const previous = previousValues?.[column];
            if (value === undefined || previous === undefined) {
                return [];
            }

            const before = toIsoOrNull(previous);
            if (value === null) {
                return before === null ? [] : [[`undone_${column}`, before]];
            }

            return opData?.status === undefined ? [[`replaced_${column}`, before]] : [];
        }),
    );
}

/** The previous values name a refused deletion on this device; `undefined` leaves them out of the JSON. */
function toUploadPayload(entry: CrudEntry): Record<string, unknown> {
    const extra: Record<string, unknown> = {
        // Not a column of the client schema, so PowerSync leaves it out. The payload keeps its shape all the same.
        ...(entry.op === UpdateType.PUT && { id: entry.id }),
        ...timesBeforeChange(entry),
        ...(entry.metadata != null && (JSON.parse(entry.metadata) as Record<string, unknown>)),
    };

    return {
        ...(entry.toJSON() as Record<string, unknown>),
        ...(Object.keys(extra).length > 0 && {
            data: { ...entry.opData, ...extra },
        }),
        old: undefined,
        metadata: undefined,
    };
}

/** PowerSync passes the error on: the sync state then knows that our server refused, and why. */
function rethrowForPowerSync(error: unknown): never {
    throw toAppServerSyncError(error);
}

/** All that PowerSync waits for from the app server. */
type Exchange = {
    /** Rejects unless the session belongs to the user whose data is open. */
    requireSession: () => Promise<void>;
    request: typeof requestJson;
    hasEnded: () => boolean;
};

/**
 * PowerSync waits for the end of the exchange before it closes the local data. Once `closing` is aborted, nothing here
 * is waited for any more. The check of the session and the renewal of the CSRF token go on for the others who asked.
 */
function createExchange(
    requireSession: () => Promise<void>,
    closing: AbortSignal,
): Exchange {
    async function untilClosing<T>(ask: () => Promise<T>): Promise<T> {
        closing.throwIfAborted();
        const settled = new AbortController();
        const closed = new Promise<never>((_resolve, reject) => {
            closing.addEventListener(
                "abort",
                () => reject(closing.reason as Error),
                { signal: settled.signal },
            );
        });

        try {
            return await Promise.race([ask(), closed]);
        } finally {
            settled.abort();
        }
    }

    return {
        requireSession: () => untilClosing(requireSession),
        request: (url, options) =>
            untilClosing(() =>
                requestJson(url, { ...options, signal: closing }),
            ),
        hasEnded: () => closing.aborted,
    };
}

/** How many writes an upload holds, unless one action has more. */
const UPLOAD_SIZE = 100;

/**
 * The first actions of the queue, each of them whole: the server applies or refuses the writes of an action together.
 * Null when the queue is empty.
 */
async function nextBatch(
    database: CommonPowerSyncDatabase,
): Promise<Pick<CrudTransaction, "crud" | "complete"> | null> {
    const batch: CrudEntry[] = [];
    let last: CrudTransaction | undefined;

    for await (const action of database.getCrudTransactions()) {
        if (last !== undefined && batch.length + action.crud.length > UPLOAD_SIZE) {
            break;
        }
        batch.push(...action.crud);
        last = action;
    }

    // The end of an action is also the end of those before it.
    return last === undefined ? null : { crud: batch, complete: last.complete };
}

/**
 * Sends the queue, a batch at a time. Rejects when the rest of it stays on the device.
 *
 * The server knows a change by the device and its number (`op_id`), which PowerSync never gives twice: sent again after
 * an answer that was lost, it is not applied again.
 *
 * The session is checked before each batch: someone else may sign in while a long queue leaves.
 */
async function uploadQueue(
    database: CommonPowerSyncDatabase,
    { requireSession, request, hasEnded }: Exchange,
): Promise<void> {
    await requireSession();
    const clientId = await database.getClientId();
    let batch = await nextBatch(database);

    while (batch !== null) {
        const body = JSON.stringify({
            client_id: clientId,
            crud: batch.crud.map(toUploadPayload),
        });
        const payload = await request(upload.url(), {
            method: "POST",
            withCsrf: true,
            headers: {
                "Content-Type": "application/json",
            },
            body,
        }).catch(async (error: unknown) => {
            // Ended by the app itself, it tells nothing about the network or the server.
            if (!hasEnded()) {
                await recordUploadFailure(database, error);
            }
            throw error;
        });

        // Keep the queue unless the server accounted for every entry we sent.
        const results = parseUploadResults(payload);
        if (results.length !== batch.crud.length) {
            throw new Error(
                "Upload response does not match the entries sent.",
            );
        }

        // Before the queue moves on: PowerSync then restores the server state, and a row
        // created offline disappears with its name. A change that left the queue without a notice was accepted.
        await recordUploadNotices(database, batch.crud, results);
        await batch.complete();
        await clearUploadBlock(database);
        await requireSession();
        batch = await nextBatch(database);
    }
}

/**
 * @param requireSession rejects unless the session belongs to the user whose data is open
 * @param closing aborted when the local data closes
 */
export function createAppPowerSyncConnector(
    requireSession: () => Promise<void>,
    closing: AbortSignal,
): PowerSyncBackendConnector {
    const exchange = createExchange(requireSession, closing);

    return {
        async fetchCredentials() {
            const res = await exchange
                .requireSession()
                .then(() =>
                    exchange.request(credentials.url(), {
                        method: "GET",
                        withCsrf: true,
                    }),
                )
                .catch(rethrowForPowerSync);

            const endpoint =
                typeof res?.endpoint === "string" ? res.endpoint : "";
            const token = typeof res?.token === "string" ? res.token : "";

            if (endpoint.length === 0 || token.length === 0) {
                return null;
            }

            return { endpoint, token };
        },

        async uploadData(database: CommonPowerSyncDatabase) {
            await uploadQueue(database, exchange).catch(
                rethrowForPowerSync,
            );
        },
    };
}
