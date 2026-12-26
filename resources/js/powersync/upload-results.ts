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
    /** What staff should know about an applied entry. Worded by the server. */
    warnings?: string[];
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
            warnings: onlyStrings(entry.warnings),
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
 * @param results
 */
export function warnedUploadResults(
    results: PowerSyncUploadEntryResult[],
): PowerSyncUploadEntryResult[] {
    return results.filter((result) => (result.warnings ?? []).length > 0);
}

/**
 * Says at once that writes were refused or accepted with a warning. The list of notices keeps the
 * details.
 *
 * @param results
 */
export function announceUploadNotices(
    results: PowerSyncUploadEntryResult[],
): void {
    announce("negative", "rejected", rejectedUploadResults(results).length);
    announce("warning", "warned", warnedUploadResults(results).length);
}

function announce(
    type: "negative" | "warning",
    message: "rejected" | "warned",
    count: number,
): void {
    if (count === 0) {
        return;
    }

    Notify.create({
        type,
        message: i18n.global.t(`sync.notices.${message}`, { count }, count),
        actions: [
            {
                label: i18n.global.t("sync.notices.view"),
                color: type === "negative" ? "white" : "dark",
                handler: () => {
                    isUploadNoticesDialogOpen.value = true;
                },
            },
        ],
    });
}

function onlyStrings(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string")
        : [];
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
        const strings = onlyStrings(messages);

        if (strings.length > 0) {
            normalized[key] = strings;
        }
    }

    return Object.keys(normalized).length > 0 ? normalized : null;
}
