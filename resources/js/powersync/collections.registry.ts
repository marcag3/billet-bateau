import type { PowerSyncDatabase } from "@powersync/web";
import { collectionFactories, collectionKeys } from "./collection-factories";
import {
    collectionRefs,
    errorMessage,
    loadFailedMessage,
    programsDeserializationError,
} from "./powersync-runtime-state";

/**
 * Opens the collections on the local tables. The sync streams are attached later, in `streams.ts`
 * and `bootstrap.ts`, after `db.connect()`, so that the replication order stays correct.
 */
export function wirePowerSyncCollections(db: PowerSyncDatabase): void {
    for (const name of collectionKeys) {
        collectionRefs[name].value = collectionFactories[name](db, (error) => {
            if (name === "programs") {
                programsDeserializationError.value = error;
            }
            console.error("PowerSync collection deserialization failed:", error);
            errorMessage.value =
                error instanceof Error ? error.message : loadFailedMessage;
        });
    }
}
