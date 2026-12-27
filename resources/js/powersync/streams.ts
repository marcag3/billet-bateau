import type { PowerSyncDatabase } from "@powersync/web";
import { watch } from "vue";
import { SESSION_LIMIT_MS } from "../store/session-confirmation";
import { PROGRAM_SCOPE_STREAM, readProgramLoad } from "./program-load-state";
import {
    activeProgramIdRef,
    powerSyncDbRef,
    powerSyncConnectorConnected,
} from "./powersync-runtime-state";

/**
 * How long PowerSync keeps the data of a program that is no longer open. Longer than the app opens
 * without the server: offline, a program that was loaded stays known as loaded, even without any row.
 */
const PROGRAM_SCOPE_TTL_SECONDS = SESSION_LIMIT_MS / 1000 + 24 * 60 * 60;

let programScopeUnsubscribe: null | (() => void) = null;

let programScopeAttachSeq = 0;

let userScopeUnsubscribe: null | (() => void) = null;

function runStreamUnsubscribe(
    unsubscribe: (() => void) | null,
    label: string,
): void {
    if (!unsubscribe) {
        return;
    }

    try {
        unsubscribe();
    } catch (error) {
        console.warn(`PowerSync ${label} unsubscribe failed:`, error);
    }
}

function detachUserScopeStream(): void {
    const unsubscribe = userScopeUnsubscribe;
    userScopeUnsubscribe = null;
    runStreamUnsubscribe(unsubscribe, "user_scope");
}

/**
 * Subscribe to `user_scope` after `db.connect()` so stream timing matches the connector.
 */
export async function attachUserScopeStream(
    db: PowerSyncDatabase,
): Promise<void> {
    detachUserScopeStream();
    const sub = await db.syncStream("user_scope").subscribe();
    userScopeUnsubscribe = () => {
        sub.unsubscribe();
    };
}

/**
 * Subscribe to `program_scope` for the current active program (or tear down when none).
 * Safe to call repeatedly (e.g. after `db.connect()` when the router already set the program).
 * Resolves once the device has told whether it holds the data of the program.
 */
export async function attachProgramScopeStreamSubscription(): Promise<void> {
    if (typeof window === "undefined") {
        return;
    }

    const unsubscribe = programScopeUnsubscribe;
    programScopeUnsubscribe = null;
    runStreamUnsubscribe(unsubscribe, "program_scope");

    const db = powerSyncDbRef.value;
    const newPid = activeProgramIdRef.value.trim();
    if (newPid.length === 0 || !db || !powerSyncConnectorConnected) {
        return;
    }

    const attachSeq = ++programScopeAttachSeq;

    void db
        .syncStream(PROGRAM_SCOPE_STREAM, { program_id: newPid })
        .subscribe({ ttl: PROGRAM_SCOPE_TTL_SECONDS })
        .then((sub) => {
            if (attachSeq !== programScopeAttachSeq) {
                sub.unsubscribe();
                return;
            }

            programScopeUnsubscribe = () => {
                sub.unsubscribe();
            };
        })
        .catch((err) => {
            console.error("program_scope subscribe failed:", err);
        });

    await readProgramLoad(db, newPid);
}

export function detachAllPowerSyncStreams(): void {
    const programUnsubscribe = programScopeUnsubscribe;
    programScopeUnsubscribe = null;
    runStreamUnsubscribe(programUnsubscribe, "program_scope");
    detachUserScopeStream();
}

export function registerProgramScopeStreamWatch(): void {
    if (typeof window === "undefined") {
        return;
    }
    watch(activeProgramIdRef, () => {
        void attachProgramScopeStreamSubscription();
    });
}
