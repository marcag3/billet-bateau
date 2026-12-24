import type {
    CommonPowerSyncDatabase,
    CrudEntry,
    PowerSyncBackendConnector,
} from "@powersync/common";
import { credentials, upload } from "../routes/api/powersync";
import { i18n } from "../utilities/i18n";
import { requestJson } from "./http.client";
import { recordUploadNotices } from "../powersync/upload-notices";
import {
    clearUploadBlock,
    recordUploadFailure,
} from "../powersync/upload-queue-block";
import {
    announceUploadRejections,
    parseUploadResults,
} from "../powersync/upload-results";

/** The previous values name a refused deletion on this device; `undefined` leaves them out of the JSON. */
function toUploadPayload(entry: CrudEntry): Record<string, unknown> {
    return { ...(entry.toJSON() as Record<string, unknown>), old: undefined };
}

export function createAppPowerSyncConnector(): PowerSyncBackendConnector {
    return {
        async fetchCredentials() {
            const res = await requestJson(credentials.url(), {
                method: "GET",
                withCsrf: true,
            });

            const endpoint =
                typeof res?.endpoint === "string" ? res.endpoint : "";
            const token = typeof res?.token === "string" ? res.token : "";

            if (endpoint.length === 0 || token.length === 0) {
                return null;
            }

            return { endpoint, token };
        },

        async uploadData(database: CommonPowerSyncDatabase) {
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
                        // Staff read the refusals in the language of the app.
                        "Accept-Language": i18n.global.locale.value,
                    },
                    body,
                }).catch(async (error: unknown) => {
                    await recordUploadFailure(database, error);
                    throw error;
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
                await recordUploadNotices(database, batch.crud, results);
                await batch.complete();
                await clearUploadBlock(database);
                announceUploadRejections(results);
                batch = await database.getCrudBatch(100);
            }
        },
    };
}
