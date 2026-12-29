import { shallowRef } from "vue";
import type { PowerSyncCollectionKey } from "./collection-factories";

/**
 * The lists whose last load from the local database failed, or never got an answer: their rows are `null`, and stay so
 * until they load. Alone in this file: the fields of the public pages read it, and must not load the local database
 * with it.
 */
export const failedLists = shallowRef<ReadonlySet<PowerSyncCollectionKey>>(new Set());

export function recordListLoad(name: PowerSyncCollectionKey, hasFailed: boolean): void {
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
