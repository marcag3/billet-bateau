import { Notify } from "quasar";
import { i18n } from "../utilities/i18n";
import { isUploadNoticesDialogOpen, type UploadNoticeCounts } from "./upload-notices";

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
 * Says at once that writes were refused, accepted with a warning, or did not delete their row. The list of
 * notices keeps the details, and the messages count what it shows: one change per row, however many writes it
 * covers.
 *
 * @param counts
 */
export function announceUploadNotices(counts: UploadNoticeCounts): void {
    announce("negative", "rejected", counts.rejected);
    announce("warning", "warned", counts.warning);
    announce("warning", "kept", counts.kept);
}

function announce(
    type: "negative" | "warning",
    message: "rejected" | "warned" | "kept",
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
