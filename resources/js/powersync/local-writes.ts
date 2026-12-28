import type { Transaction } from "@tanstack/db";
import { translate } from "../utilities/i18n";
import { UserFacingError } from "../utilities/user-facing-error";
import { getAppPowerSyncContext } from "./app-powersync.runtime";
import type {
    PowerSyncCollectionKey,
    PowerSyncCollections,
} from "./collection-factories";

/** The local database is closed, or not open yet. */
export class LocalDataNotReadyError extends UserFacingError {
    public constructor() {
        super(translate("sync.dataNotReady"));
        this.name = "LocalDataNotReadyError";
    }
}

/** The collection to read or write now. Throws `LocalDataNotReadyError` without one. */
export function readyCollection<K extends PowerSyncCollectionKey>(
    name: K,
): PowerSyncCollections[K] {
    const collection = getAppPowerSyncContext().collections[name].value;
    if (!collection) {
        throw new LocalDataNotReadyError();
    }

    return collection;
}

/**
 * Saves one change on this device, and queues it for the server. Rejects when the device refuses it, or when the
 * data is not ready. Says nothing to staff: that is up to the caller.
 *
 * An action that changes several rows uses `writeTogether()`: the server applies each call of this one separately, and
 * may refuse only one of them.
 *
 * @param change Makes the change, and returns its transaction.
 */
export async function writeLocally<K extends PowerSyncCollectionKey>(
    name: K,
    change: (collection: PowerSyncCollections[K]) => Transaction,
): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- The one place that knows it.
    await change(readyCollection(name)).isPersisted.promise;
}
