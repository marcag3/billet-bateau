import { ref, shallowRef, type Ref, type ShallowRef } from "vue";
import type { PowerSyncDatabase } from "@powersync/web";
import {
    collectionKeys,
    type PowerSyncCollectionKey,
    type PowerSyncCollections,
} from "./collection-factories";
import { translate } from "../utilities/i18n";

export const DB_FILENAME = "billbateau-app-v26.db";

export const loadFailedMessage = translate("sync.unableLoadSync");
export const persistenceLimitedMessage = translate("sync.persistenceLimited");

export type PowerSyncCollectionRefs = {
    [K in PowerSyncCollectionKey]: ShallowRef<PowerSyncCollections[K] | null>;
};

export const collectionRefs = Object.fromEntries(
    collectionKeys.map((name) => [name, shallowRef(null)]),
) as PowerSyncCollectionRefs;

export const isLoading = ref(true);
/** Technical detail, not worded for the screen. */
export const errorMessage = ref("");
export const programsDeserializationError = ref<unknown>(null);
export const hasBootstrappedCollection = ref(false);
/**
 * True after PowerSync reports initial sync completion for `user_scope` (priority 1).
 * Used to avoid flashing an empty programs list while the first replication is still in flight.
 */
export const initialUserScopeSyncComplete = ref(false);
/** True when the last start failed: the local data cannot be read or written. */
export const persistenceUnavailable = ref(false);
/** True when the last start failed for want of a script of the database: only a page load asks for it again. */
export const isStartScriptMissing = ref(false);
/** The lists whose last load from the local database failed: their rows are `null`, and stay so until they load. */
export const failedLists = shallowRef<ReadonlySet<PowerSyncCollectionKey>>(
    new Set(),
);
export const outboxPendingCount = ref(0);

export const powerSyncDbRef = shallowRef<PowerSyncDatabase | null>(null);

export const currentUserIdRef = ref("");

export const activeProgramIdRef = ref("");

export let powerSyncStatusUnsubscribe: null | (() => void) = null;

export function setPowerSyncStatusUnsubscribe(
    value: null | (() => void),
): void {
    powerSyncStatusUnsubscribe = value;
}

/**
 * True only after `PowerSyncDatabase.connect()` resolves. Used so `program_scope`
 * is not subscribed before the connector is live.
 */
export let powerSyncConnectorConnected = false;

export function setPowerSyncConnectorConnected(value: boolean): void {
    powerSyncConnectorConnected = value;
}

/**
 * @param programId
 */
export function setActiveProgramId(programId: string | null | undefined): void {
    activeProgramIdRef.value =
        programId == null || programId === "" ? "" : String(programId).trim();
}

export function getActiveProgramIdRef(): Ref<string> {
    return activeProgramIdRef;
}
