import type { Ref, ShallowRef } from "vue";
import type { PowerSyncDatabase } from "@powersync/web";
import { bootstrapAppPowerSync, teardownAppPowerSync } from "./bootstrap";
import { countOutboxWrites } from "./outbox";
import {
    activeProgramIdRef,
    collectionRefs,
    currentUserIdRef,
    errorMessage,
    failedLists,
    hasBootstrappedCollection,
    initialUserScopeSyncComplete,
    isLoading,
    isStartScriptMissing,
    outboxPendingCount,
    persistenceLimitedMessage,
    persistenceUnavailable,
    powerSyncDbRef,
    programsDeserializationError,
    getActiveProgramIdRef,
    type PowerSyncCollectionRefs,
} from "./powersync-runtime-state";

export type AppPowerSyncContext = {
    collections: PowerSyncCollectionRefs;
    activeProgramIdRef: Ref<string>;
    getActiveProgramIdRef: typeof getActiveProgramIdRef;
    bootstrapAppPowerSync: typeof bootstrapAppPowerSync;
    teardownAppPowerSync: typeof teardownAppPowerSync;
    countOutboxWrites: typeof countOutboxWrites;
    isLoading: Ref<boolean>;
    errorMessage: Ref<string>;
    failedLists: typeof failedLists;
    programsDeserializationError: Ref<unknown>;
    hasBootstrappedCollection: Ref<boolean>;
    initialUserScopeSyncComplete: Ref<boolean>;
    persistenceUnavailable: Ref<boolean>;
    isStartScriptMissing: Ref<boolean>;
    persistenceLimitedMessage: typeof persistenceLimitedMessage;
    powerSyncDbRef: ShallowRef<PowerSyncDatabase | null>;
    currentUserIdRef: Ref<string>;
    outboxPendingCount: typeof outboxPendingCount;
};

const appPowerSyncContext: AppPowerSyncContext = {
    collections: collectionRefs,
    activeProgramIdRef,
    getActiveProgramIdRef,
    bootstrapAppPowerSync,
    teardownAppPowerSync,
    countOutboxWrites,
    isLoading,
    errorMessage,
    failedLists,
    programsDeserializationError,
    hasBootstrappedCollection,
    initialUserScopeSyncComplete,
    persistenceUnavailable,
    isStartScriptMissing,
    persistenceLimitedMessage,
    powerSyncDbRef,
    currentUserIdRef,
    outboxPendingCount,
};

export function getAppPowerSyncContext(): AppPowerSyncContext {
    return appPowerSyncContext;
}
