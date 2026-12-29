import type { PowerSyncDatabase } from "@powersync/web";
import {
    collectionFactories,
    collectionKeys,
} from "./collection-factories";
import {
    collectionRefs,
    hasUnreadableRows,
    powerSyncDbRef,
    programsDeserializationError,
} from "./powersync-runtime-state";
import { recordListLoad } from "./failed-lists";
import { reportPowerSyncError } from "./sentry-report";

/**
 * Opens the collections on the local tables. The open program is asked for later: see `connectToServer()` in
 * `bootstrap.ts`.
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
                hasUnreadableRows.value = true;
            },
            onLoadFailed: (error) => {
                if (isOpen()) {
                    recordListLoad(name, true);
                    reportPowerSyncError(
                        `The local list ${name} could not load`,
                        error,
                    );
                }
            },
            onLoaded: () => {
                if (isOpen()) {
                    recordListLoad(name, false);
                }
            },
        });
    }
}
