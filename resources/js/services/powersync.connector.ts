import {
    UpdateType,
    type CommonPowerSyncDatabase,
    type CrudEntry,
    type CrudTransaction,
    type PowerSyncBackendConnector,
} from "@powersync/common";
import { credentials, upload } from "../routes/api/powersync";
import { OTHER_OWNER_STATUS, OWNER_HEADER, requestErrorStatus, requestJson } from "./http.client";
import { AppServerSyncError, toAppServerSyncError } from "../powersync/sync-error";
import type { QueuedMetadata } from "../powersync/local-writes";
import { syncState } from "../powersync/sync-health-state";
import { settleAnswers } from "../powersync/upload-answers";
import {
    isSendingHere,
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
    const { action_program_id: programId, ...metadata } =
        entry.metadata == null ? {} : (JSON.parse(entry.metadata) as QueuedMetadata);
    const extra: Record<string, unknown> = {
        // Not a column of the client schema, so PowerSync leaves it out. The payload keeps its shape all the same.
        ...(entry.op === UpdateType.PUT && { id: entry.id }),
        ...timesBeforeChange(entry),
        ...metadata,
    };

    return {
        ...(entry.toJSON() as Record<string, unknown>),
        ...(Object.keys(extra).length > 0 && {
            data: { ...entry.opData, ...extra },
        }),
        // Beside the data: the server never applies it. A write queued before the app named its program has none.
        program_id: programId,
        old: undefined,
        metadata: undefined,
    };
}

/** PowerSync passes the error on: the sync state then knows that our server refused, and why. */
function rethrowForPowerSync(error: unknown): never {
    throw toAppServerSyncError(error);
}

/** The session of the browser, for the local data that is open. */
export type OwnerSession = {
    /** Whose local data it is. The server refuses a request that comes with the session of someone else. */
    ownerId: string;
    /** Rejects when this tab knows that the session is not theirs. */
    require: () => Promise<void>;
    /** Asks who has the session now, after the server refused, and follows them. */
    follow: () => Promise<unknown>;
};

export function otherOwnerError(options?: ErrorOptions): AppServerSyncError {
    return new AppServerSyncError(
        "session",
        "The session is not the one of the owner of the local data.",
        options,
    );
}

type ExchangeRequest = {
    method: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
};

/** All that PowerSync waits for from the app server. */
type Exchange = {
    requireSession: () => Promise<void>;
    request: (url: string, options: ExchangeRequest) => ReturnType<typeof requestJson>;
    hasEnded: () => boolean;
};

/**
 * PowerSync waits for the end of the exchange before it closes the local data. Once `closing` is aborted, nothing here
 * is waited for any more. The check of the session and the renewal of the CSRF token go on for the others who asked.
 */
function createExchange(
    session: OwnerSession,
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

    /** Only the server knows whose session a request arrives with: someone may sign in, here or in another tab, while it leaves. */
    async function requestAsOwner(url: string, options: ExchangeRequest): ReturnType<typeof requestJson> {
        try {
            return await requestJson(url, {
                ...options,
                headers: { ...options.headers, [OWNER_HEADER]: session.ownerId },
                withCsrf: true,
                signal: closing,
            });
        } catch (error) {
            if (requestErrorStatus(error) !== OTHER_OWNER_STATUS) {
                throw error;
            }

            // Without an answer, the next attempt is refused too, and asks again.
            await session.follow().catch(() => undefined);
            throw otherOwnerError({ cause: error });
        }
    }

    return {
        requireSession: () => untilClosing(session.require),
        request: (url, options) => untilClosing(() => requestAsOwner(url, options)),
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
 * The session is checked before each batch: someone else may sign in while a long queue leaves. So is the turn to send:
 * another tab may have taken it from this one, and sends the rest.
 */
async function uploadQueue(
    database: CommonPowerSyncDatabase,
    { requireSession, request }: Exchange,
    hasLostTurn: () => Promise<boolean>,
): Promise<void> {
    await requireSession();
    const clientId = await database.getClientId();
    let batch = await nextBatch(database);

    while (batch !== null && !(await hasLostTurn())) {
        const body = JSON.stringify({
            client_id: clientId,
            crud: batch.crud.map(toUploadPayload),
        });
        const payload = await request(upload.url(), {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body,
        });

        // Keep the queue unless the server accounted for every entry we sent.
        const results = parseUploadResults(payload);
        if (results.length !== batch.crud.length) {
            throw new Error(
                "Upload response does not match the entries sent.",
            );
        }

        if (await settleAnswers(database, batch.crud, results)) {
            await batch.complete();
        }
        await requireSession();
        batch = await nextBatch(database);
    }
}

/**
 * @param session
 * @param closing aborted when the local data closes
 * @param hasLostTurn whether another tab now sends the queue in place of this one
 */
export function createAppPowerSyncConnector(
    session: OwnerSession,
    closing: AbortSignal,
    hasLostTurn: () => Promise<boolean> = async () => false,
): PowerSyncBackendConnector {
    const exchange = createExchange(session, closing);

    return {
        async fetchCredentials() {
            const res = await exchange
                .requireSession()
                .then(() =>
                    exchange.request(credentials.url(), { method: "GET" }),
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
            isSendingHere.value = true;

            try {
                await uploadQueue(database, exchange, hasLostTurn);
            } catch (error) {
                // The other tab tells what became of the queue. This request may have failed while the tab slept.
                if (!exchange.hasEnded() && (await hasLostTurn())) {
                    return;
                }
                // Ended by the app itself, it tells nothing about the network or the server.
                if (!exchange.hasEnded()) {
                    const { kind, isNetworkMissing } = syncState.value;
                    await recordUploadFailure(
                        database,
                        error,
                        isNetworkMissing || kind === "session_expired",
                    );
                }
                rethrowForPowerSync(error);
            } finally {
                isSendingHere.value = false;
            }
        },
    };
}
