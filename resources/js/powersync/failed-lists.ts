import { shallowRef } from "vue";
import type { PowerSyncCollectionKey } from "./collection-factories";

/**
 * The lists whose last load from the local database failed: their rows are `null`, and stay so until they load.
 * Alone in this file: the fields of the public pages read it, and must not load the local database with it.
 */
export const failedLists = shallowRef<ReadonlySet<PowerSyncCollectionKey>>(new Set());
