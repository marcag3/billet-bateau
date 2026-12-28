import { computed } from "vue";
import { syncView } from "../powersync/sync-health-state";

/** What keeps the data from arriving now, or null while they still can. */
export function useSyncObstacle() {
    return computed(() => syncView.value.obstacle);
}
