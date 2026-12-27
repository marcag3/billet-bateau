import { computed } from "vue";
import { findSyncObstacle } from "../powersync/sync-health";
import { syncHealthSnapshot } from "../powersync/sync-health-state";

/** What keeps the data from arriving now, or null while they still can. */
export function useSyncObstacle() {
    return computed(() =>
        findSyncObstacle(syncHealthSnapshot.value, Date.now()),
    );
}
