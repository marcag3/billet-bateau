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
