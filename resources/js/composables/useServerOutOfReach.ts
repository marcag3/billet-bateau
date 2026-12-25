import { computed } from 'vue';
import { isNetworkMissing } from '../powersync/sync-health';
import { syncHealthSnapshot } from '../powersync/sync-health-state';

/** Whether to tell, before staff try, that what needs the server would fail now. */
export function useServerOutOfReach() {
    return computed(() => isNetworkMissing(syncHealthSnapshot.value));
}
