import type { PowerSyncDatabase } from "@powersync/web";
import {
    collectionFactories,
    collectionKeys,
    type PowerSyncCollectionKey,
} from "./collection-factories";
import {
    collectionRefs,
    errorMessage,
    failedLists,
    loadFailedMessage,
    powerSyncDbRef,
    programsDeserializationError,
} from "./powersync-runtime-state";
import { reportPowerSyncError } from "./sentry-report";

function recordLoad(name: PowerSyncCollectionKey, hasFailed: boolean): void {
    if (failedLists.value.has(name) === hasFailed) {
        return;
    }

    const names = new Set(failedLists.value);
    if (hasFailed) {
        names.add(name);
    } else {
        names.delete(name);
    }
    failedLists.value = names;
}

/**
 * Opens the collections on the local tables. The sync streams are attached later, in `streams.ts`
 * and `bootstrap.ts`, after `db.connect()`, so that the replication order stays correct.
 */
export function wirePowerSyncCollections(db: PowerSyncDatabase): void {
    for (const name of collectionKeys) {
        // A sign-out closes the database while lists may still load: that is not a failure.
        const isOpen = (): boolean => powerSyncDbRef.value === db;

        collectionRefs[name].value = collectionFactories[name](db, {
            onDeserializationError: (error) => {
                if (name === "programs") {
                    programsDeserializationError.value = error;
                }
                console.error("PowerSync collection deserialization failed:", error);
                errorMessage.value =
                    error instanceof Error ? error.message : loadFailedMessage;
            },
            onLoadFailed: (error) => {
                if (isOpen()) {
                    recordLoad(name, true);
                    reportPowerSyncError(
                        `The local list ${name} could not load`,
                        error,
                    );
                }
            },
            onLoaded: () => {
                if (isOpen()) {
                    recordLoad(name, false);
                }
            },
        });
    }
}
