import type { PowerSyncDatabase } from "@powersync/web";
import { watch } from "vue";
import { SESSION_LIMIT_MS } from "../store/session-confirmation";
import { PROGRAM_SCOPE_STREAM, readProgramLoad } from "./program-load-state";
import {
    activeProgramIdRef,
    powerSyncDbRef,
    isSyncClientReady,
} from "./powersync-runtime-state";

/**
 * How long PowerSync keeps the data of a program that is no longer open. Longer than the app opens
 * without the server: offline, a program that was loaded stays known as loaded, even without any row.
 */
const PROGRAM_SCOPE_TTL_SECONDS = SESSION_LIMIT_MS / 1000 + 24 * 60 * 60;

let programScopeUnsubscribe: null | (() => void) = null;

let programScopeAttachSeq = 0;

/**
 * Leaves the open program, even if its subscription has not arrived yet. `user_scope` has no subscription here:
 * `auto_subscribe` makes it.
 */
export function detachProgramScopeStream(): void {
    programScopeAttachSeq += 1;
    const unsubscribe = programScopeUnsubscribe;
    programScopeUnsubscribe = null;

    try {
        unsubscribe?.();
    } catch (error) {
        console.warn("PowerSync program_scope unsubscribe failed:", error);
    }
}

function subscribeToProgram(db: PowerSyncDatabase, programId: string): void {
    const attachSeq = programScopeAttachSeq;

    void db
        .syncStream(PROGRAM_SCOPE_STREAM, { program_id: programId })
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
}

/**
 * Subscribe to `program_scope` for the current active program (or tear down when none), once PowerSync can take it.
 * Safe to call repeatedly (e.g. when the sync client is ready and the router already set the program).
 * Resolves once the device has told whether it holds the data of the program.
 */
export async function attachProgramScopeStreamSubscription(): Promise<void> {
    if (typeof window === "undefined") {
        return;
    }

    detachProgramScopeStream();

    const db = powerSyncDbRef.value;
    const newPid = activeProgramIdRef.value.trim();
    if (newPid.length === 0 || !db) {
        return;
    }

    if (isSyncClientReady) {
        subscribeToProgram(db, newPid);
    }

    await readProgramLoad(db, newPid);
}

export function registerProgramScopeStreamWatch(): void {
    if (typeof window === "undefined") {
        return;
    }
    watch(activeProgramIdRef, () => {
        void attachProgramScopeStreamSubscription();
    });
}
