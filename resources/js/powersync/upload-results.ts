import { Notify } from "quasar";
import { i18n } from "../utilities/i18n";
import { isUploadNoticesDialogOpen } from "./upload-notices";

export type PowerSyncUploadEntryStatus = "applied" | "rejected";

export type PowerSyncUploadEntryResult = {
    id: string;
    type: string | null;
    op: string | null;
    status: PowerSyncUploadEntryStatus;
    errors?: Record<string, string[]> | null;
};

export type PowerSyncUploadBatchResult = {
    ok: boolean;
    results: PowerSyncUploadEntryResult[];
};

/**
 * @param payload
 */
export function parseUploadResults(
    payload: Record<string, unknown>,
): PowerSyncUploadEntryResult[] {
    const results = payload.results;

    if (!Array.isArray(results)) {
        return [];
    }

    return results
        .filter((entry): entry is Record<string, unknown> => {
            return entry != null && typeof entry === "object";
        })
        .map((entry) => ({
            id: typeof entry.id === "string" ? entry.id : "",
            type: typeof entry.type === "string" ? entry.type : null,
            op: typeof entry.op === "string" ? entry.op : null,
            status: entry.status === "rejected" ? "rejected" : "applied",
            errors: normalizeUploadErrors(entry.errors),
        }));
}

/**
 * @param results
 */
export function rejectedUploadResults(
    results: PowerSyncUploadEntryResult[],
): PowerSyncUploadEntryResult[] {
    return results.filter((result) => result.status === "rejected");
}

/**
 * Says at once that writes were refused. The list of notices keeps the details.
 *
 * @param results
 */
export function announceUploadRejections(
    results: PowerSyncUploadEntryResult[],
): void {
    const count = rejectedUploadResults(results).length;

    if (count === 0) {
        return;
    }

    Notify.create({
        type: "negative",
        message: i18n.global.t("sync.notices.rejected", { count }, count),
        actions: [
            {
                label: i18n.global.t("sync.notices.view"),
                color: "white",
                handler: () => {
                    isUploadNoticesDialogOpen.value = true;
                },
            },
        ],
    });
}

/**
 * @param value
 */
function normalizeUploadErrors(
    value: unknown,
): Record<string, string[]> | null {
    if (value == null || typeof value !== "object") {
        return null;
    }

    const normalized: Record<string, string[]> = {};

    for (const [key, messages] of Object.entries(
        value as Record<string, unknown>,
    )) {
        if (!Array.isArray(messages)) {
            continue;
        }

        const strings = messages.filter(
            (message): message is string => typeof message === "string",
        );

        if (strings.length > 0) {
            normalized[key] = strings;
        }
    }

    return Object.keys(normalized).length > 0 ? normalized : null;
}
