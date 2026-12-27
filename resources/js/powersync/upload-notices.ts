import type { CommonPowerSyncDatabase, CrudEntry } from "@powersync/common";
import { ref, shallowRef } from "vue";
import { powerSyncDbRef } from "./powersync-runtime-state";
import {
    describeUploadSubject,
    type UploadNoticeSubject,
} from "./upload-notice-subject";
import type { PowerSyncUploadEntryResult } from "./upload-results";

/** The oldest notices go first, so a device that keeps failing does not fill its storage. */
export const MAX_UPLOAD_NOTICES = 500;

/**
 * `warning`: the write was applied, but staff should know something about it. `kept`: the server accepted a deletion,
 * but the row stays for other people.
 */
export type UploadNoticeOutcome = "rejected" | "warning" | "kept";

/** How many notices of each outcome an upload added or completed. */
export type UploadNoticeCounts = Record<UploadNoticeOutcome, number>;

export type UploadNotice = UploadNoticeSubject & {
    id: string;
    outcome: UploadNoticeOutcome;
    entity_type: string;
    op: string;
    /** Worded by the server, in the language of the app at the time. */
    reasons: string[];
    recorded_at: string;
};

type UploadNoticeRow = Omit<UploadNotice, "reasons"> & { reasons: string };

const COLUMNS = [
    "id",
    "outcome",
    "entity_type",
    "op",
    "name",
    "booking_name",
    "trip_name",
    "departure_at",
    "timezone",
    "details",
    "reasons",
    "recorded_at",
] as const satisfies readonly (keyof UploadNotice)[];

/** Newest first. Follows the local table, so every tab of the device shows the same list. */
export const uploadNotices = shallowRef<UploadNotice[]>([]);

export const isUploadNoticesDialogOpen = ref(false);

function parseReasons(value: string | null): string[] {
    try {
        const reasons: unknown = JSON.parse(value ?? "[]");

        return Array.isArray(reasons) ? reasons.map(String) : [];
    } catch {
        return [];
    }
}

/** Null when there is nothing to tell. */
function toOutcome(
    op: string,
    result: PowerSyncUploadEntryResult,
): Pick<UploadNotice, "outcome" | "reasons"> | null {
    if (result.status === "rejected") {
        return {
            outcome: "rejected",
            reasons: Object.values(result.errors ?? {}).flat(),
        };
    }

    const warnings = result.warnings ?? [];

    return warnings.length > 0
        ? { outcome: op === "DELETE" ? "kept" : "warning", reasons: warnings }
        : null;
}

/**
 * Keeps one notice per row and outcome: a write sent again, or several writes to the same row, add their
 * reasons to it.
 *
 * @param db
 * @param entries the batch as it was sent
 * @param results the answer of the server, in the same order
 */
export async function recordUploadNotices(
    db: CommonPowerSyncDatabase,
    entries: CrudEntry[],
    results: PowerSyncUploadEntryResult[],
): Promise<UploadNoticeCounts> {
    const notices: UploadNotice[] = [];

    for (const [index, result] of results.entries()) {
        const entry = entries[index];
        if (entry === undefined) {
            continue;
        }

        const notice = toOutcome(entry.op, result);
        if (notice === null) {
            continue;
        }

        notices.push({
            ...(await describeUploadSubject(db, entry)),
            id: `${notice.outcome}:${entry.table}:${entry.id}`,
            outcome: notice.outcome,
            entity_type: entry.table,
            op: entry.op,
            reasons: notice.reasons,
            recorded_at: new Date().toISOString(),
        });
    }

    const outcomeById = new Map(notices.map(({ id, outcome }) => [id, outcome]));
    const ids = [...outcomeById.keys()];
    const outcomes = [...outcomeById.values()];
    const counts: UploadNoticeCounts = {
        rejected: outcomes.filter((outcome) => outcome === "rejected").length,
        warning: outcomes.filter((outcome) => outcome === "warning").length,
        kept: outcomes.filter((outcome) => outcome === "kept").length,
    };

    if (ids.length === 0) {
        return counts;
    }

    await db.writeTransaction(async (tx) => {
        for (const notice of notices) {
            const previous = await tx.getOptional<UploadNoticeRow>(
                "SELECT * FROM upload_notices WHERE id = ?",
                [notice.id],
            );
            const row: UploadNoticeRow = {
                ...notice,
                // Nothing else can apply to a row whose creation was refused.
                op: previous?.op === "PUT" ? previous.op : notice.op,
                reasons: JSON.stringify([
                    ...new Set([
                        ...parseReasons(previous?.reasons ?? null),
                        ...notice.reasons,
                    ]),
                ]),
            };

            await tx.execute("DELETE FROM upload_notices WHERE id = ?", [
                notice.id,
            ]);
            await tx.execute(
                `INSERT INTO upload_notices (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")})`,
                COLUMNS.map((column) => row[column]),
            );
        }

        // The notices of this upload stay, even when the clock of the device went back since the others.
        await tx.execute(
            `DELETE FROM upload_notices WHERE id NOT IN (
                SELECT id FROM upload_notices
                ORDER BY id IN (${ids.map(() => "?").join(", ")}) DESC, recorded_at DESC LIMIT ?
            )`,
            [...ids, MAX_UPLOAD_NOTICES],
        );
    });

    return counts;
}

/**
 * @param db
 * @param signal stops following the table and empties the list
 */
export function watchUploadNotices(
    db: CommonPowerSyncDatabase,
    signal: AbortSignal,
): void {
    signal.addEventListener("abort", () => {
        uploadNotices.value = [];
        isUploadNoticesDialogOpen.value = false;
    });

    db.watch(
        "SELECT * FROM upload_notices ORDER BY recorded_at DESC, id",
        [],
        {
            onResult: (result) => {
                if (signal.aborted) {
                    return;
                }

                uploadNotices.value = (
                    result.array as unknown as UploadNoticeRow[]
                ).map((row) => ({ ...row, reasons: parseReasons(row.reasons) }));
            },
            onError: (error) => {
                console.error("Upload notices could not be read:", error);
            },
        },
        { signal },
    );
}

export async function dismissUploadNotice(id: string): Promise<void> {
    await powerSyncDbRef.value?.execute(
        "DELETE FROM upload_notices WHERE id = ?",
        [id],
    );
}

export async function dismissAllUploadNotices(): Promise<void> {
    await powerSyncDbRef.value?.execute("DELETE FROM upload_notices");
}
