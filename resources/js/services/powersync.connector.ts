import {
    UpdateType,
    type CommonPowerSyncDatabase,
    type CrudEntry,
    type PowerSyncBackendConnector,
} from "@powersync/common";
import { credentials, upload } from "../routes/api/powersync";
import { JsonRequestError, requestJson } from "./http.client";
import { recordUploadNotices } from "../powersync/upload-notices";
import {
    clearUploadBlock,
    recordUploadFailure,
} from "../powersync/upload-queue-block";
import {
    announceUploadNotices,
    parseUploadResults,
} from "../powersync/upload-results";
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

/**
 * The server words its 401 in the language of the app. PowerSync only passes on the text of an error, by which
 * `sync-health.ts` recognizes an expired session.
 */
function rethrowForPowerSync(error: unknown): never {
    throw error instanceof JsonRequestError && error.status === 401
        ? new JsonRequestError("Unauthenticated.", error.status)
        : error;
}

/**
 * @param requireSession rejects unless the session belongs to the user whose data is open
 */
export function createAppPowerSyncConnector(
    requireSession: () => Promise<void>,
): PowerSyncBackendConnector {
    return {
        async fetchCredentials() {
            await requireSession();

            const res = await requestJson(credentials.url(), {
                method: "GET",
                withCsrf: true,
            }).catch(rethrowForPowerSync);

            const endpoint =
                typeof res?.endpoint === "string" ? res.endpoint : "";
            const token = typeof res?.token === "string" ? res.token : "";

            if (endpoint.length === 0 || token.length === 0) {
                return null;
            }

            return { endpoint, token };
        },

        async uploadData(database: CommonPowerSyncDatabase) {
            await requireSession();

            let batch = await database.getCrudBatch(100);

            while (batch !== null) {
                const body = JSON.stringify({
                    crud: batch.crud.map(toUploadPayload),
                });
                const payload = await requestJson(upload.url(), {
                    method: "POST",
                    withCsrf: true,
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body,
                }).catch(async (error: unknown) => {
                    await recordUploadFailure(database, error);
                    return rethrowForPowerSync(error);
                });

                // A captive portal can answer 200 with its login page. Keep the queue
                // unless the server accounted for every entry we sent.
                const results = parseUploadResults(payload);
                if (results.length !== batch.crud.length) {
                    throw new Error(
                        "Upload response does not match the entries sent.",
                    );
                }

                // Before the queue moves on: PowerSync then restores the server state, and a row
                // created offline disappears with its name.
                const counts = await recordUploadNotices(database, batch.crud, results);
                await batch.complete();
                await clearUploadBlock(database);
                announceUploadNotices(counts);
                batch = await database.getCrudBatch(100);
            }
        },
    };
}
