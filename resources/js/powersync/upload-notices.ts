import type { CommonPowerSyncDatabase, CrudEntry } from "@powersync/common";
import { Notify } from "quasar";
import { ref, shallowRef } from "vue";
import { i18n } from "../utilities/i18n";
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

export type UploadNotice = UploadNoticeSubject & {
    id: string;
    outcome: UploadNoticeOutcome;
    entity_type: string;
    op: string;
    /** Worded by the server, in the language of the app at the time. */
    reasons: string[];
    recorded_at: string;
};

type UploadNoticeRow = Omit<UploadNotice, "reasons"> & {
    reasons: string;
    /** The actions that it answers, for `watchActionAnswer()`: their numbers in the queue, in JSON. */
    action_ids: string;
};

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
    "action_ids",
    "recorded_at",
] as const satisfies readonly (keyof UploadNoticeRow)[];

/** Newest first. Follows the local table, so every tab of the device shows the same list. */
export const uploadNotices = shallowRef<UploadNotice[]>([]);

export const isUploadNoticesDialogOpen = ref(false);

function parseList(value: string | null | undefined): unknown[] {
    try {
        const list: unknown = JSON.parse(value ?? "[]");

        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

const parseReasons = (value: string | null | undefined): string[] => parseList(value).map(String);

const mergeLists = (previous: string | null | undefined, added: unknown[]): string =>
    JSON.stringify([...new Set([...parseList(previous), ...added])]);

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

/** What an action is about, the best known to staff first. */
const SUBJECT_TABLES = ["bookings", "passengers", "voyages"];

/** The write of an action that names it to staff: the booking of a sale, rather than one of its tickets. */
function subjectOf([first, ...others]: [CrudEntry, ...CrudEntry[]]): CrudEntry {
    const rank = ({ table }: CrudEntry): number => {
        const index = SUBJECT_TABLES.indexOf(table);
        return index === -1 ? SUBJECT_TABLES.length : index;
    };

    return others.reduce((best, entry) => (rank(entry) < rank(best) ? entry : best), first);
}

type NoticedChange = {
    subject: CrudEntry;
    /** What the notice tells besides the subject. */
    details: string;
} & Pick<UploadNotice, "outcome" | "reasons">;

/**
 * What to tell staff, in the order of the queue. The server refuses an action whole: its writes give one notice. A
 * warning is about one row, such as a guest.
 */
function changesToNotice(entries: CrudEntry[], results: PowerSyncUploadEntryResult[]): NoticedChange[] {
    const refusedActions = new Map<number, NoticedChange>();

    return entries.flatMap((entry, index) => {
        const result = results[index];
        const notice = result && toOutcome(entry.op, result);
        if (!notice) {
            return [];
        }

        const actionId = entry.transactionId;
        if (notice.outcome !== "rejected" || actionId === undefined) {
            return [{ ...notice, subject: entry, details: "" }];
        }

        const known = refusedActions.get(actionId);
        if (known !== undefined) {
            known.reasons = [...new Set([...known.reasons, ...notice.reasons])];
            return [];
        }

        const action = entries.filter(({ transactionId }) => transactionId === actionId);
        const subject = subjectOf([entry, ...action]);
        const ticketCount = action.filter(({ table, op }) => table === "booking_tickets" && op === "PUT").length;
        const change: NoticedChange = {
            ...notice,
            subject,
            details: subject.table !== "bookings" || ticketCount === 0 ? "" : i18n.global.t("programsControl.ticketCount", { count: ticketCount }, ticketCount),
        };
        refusedActions.set(actionId, change);

        return [change];
    });
}

/**
 * The deletion of a row has a notice of its own: its last answer replaces the one before, whose reason may be settled.
 * Two refused changes are two losses, and both reasons stay.
 */
function noticeId(outcome: UploadNoticeOutcome, { op, table, id }: CrudEntry): string {
    const kind = outcome === "rejected" && op === "DELETE" ? "rejected-deletion" : outcome;

    return `${kind}:${table}:${id}`;
}

/**
 * Keeps one notice for each action that was refused, and one for each row with a warning: a write sent again, or
 * several changes of the same row, add their reasons to it.
 *
 * @param db
 * @param entries the batch as it was sent
 * @param results the answer of the server, in the same order
 */
export async function recordUploadNotices(
    db: CommonPowerSyncDatabase,
    entries: CrudEntry[],
    results: PowerSyncUploadEntryResult[],
): Promise<void> {
    const notices: (UploadNotice & { actionIds: number[] })[] = [];

    for (const { subject, details, outcome, reasons } of changesToNotice(entries, results)) {
        const description = await describeUploadSubject(db, subject);

        notices.push({
            ...description,
            details: [description.details, details].filter((detail) => detail !== "").join(" · "),
            id: noticeId(outcome, subject),
            outcome,
            entity_type: subject.table,
            op: subject.op,
            reasons,
            actionIds: subject.transactionId === undefined ? [] : [subject.transactionId],
            recorded_at: new Date().toISOString(),
        });
    }

    if (notices.length === 0) {
        return;
    }

    await db.writeTransaction(async (tx) => {
        for (const { actionIds, ...notice } of notices) {
            const previous = await tx.getOptional<UploadNoticeRow>(
                "SELECT * FROM upload_notices WHERE id = ?",
                [notice.id],
            );
            const row: UploadNoticeRow = {
                ...notice,
                // Nothing else can apply to a row whose creation was refused.
                op: previous?.op === "PUT" ? previous.op : notice.op,
                reasons: mergeLists(notice.op === "DELETE" ? null : previous?.reasons, notice.reasons),
                action_ids: mergeLists(previous?.action_ids, actionIds),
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
        const ids = [...new Set(notices.map(({ id }) => id))];
        await tx.execute(
            `DELETE FROM upload_notices WHERE id NOT IN (
                SELECT id FROM upload_notices
                ORDER BY id IN (${ids.map(() => "?").join(", ")}) DESC, recorded_at DESC LIMIT ?
            )`,
            [...ids, MAX_UPLOAD_NOTICES],
        );
    });
}

const MESSAGES = {
    rejected: { type: "negative", key: "sync.notices.rejected" },
    warning: { type: "warning", key: "sync.notices.warned" },
    kept: { type: "warning", key: "sync.notices.kept" },
} as const;

/** Says at once what became of changes. The list keeps the details, and each message counts what it shows. */
function announceNotices(notices: UploadNotice[]): void {
    for (const [outcome, { type, key }] of Object.entries(MESSAGES)) {
        const count = notices.filter((notice) => notice.outcome === outcome).length;
        if (count === 0) {
            continue;
        }

        Notify.create({
            type,
            message: i18n.global.t(key, { count }, count),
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
}

/**
 * Every tab announces the new notices: PowerSync may have sent the changes of this one from another.
 *
 * @param db
 * @param signal stops following the table and empties the list
 */
export function watchUploadNotices(
    db: CommonPowerSyncDatabase,
    signal: AbortSignal,
): void {
    /** Those already announced, or older than this start. A notice that gets a new answer has a new date. */
    let known: ReadonlySet<string> | null = null;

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

                const notices = (
                    result.array as unknown as UploadNoticeRow[]
                ).map(({ action_ids: _, ...row }) => ({ ...row, reasons: parseReasons(row.reasons) }));
                const versionOf = ({ id, recorded_at }: UploadNotice) => `${id} ${recorded_at}`;
                const announced = known;
                known = new Set(notices.map(versionOf));
                uploadNotices.value = notices;
                if (announced !== null) {
                    announceNotices(notices.filter((notice) => !announced.has(versionOf(notice))));
                }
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
