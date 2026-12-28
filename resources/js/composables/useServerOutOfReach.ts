import { computed } from 'vue';
import { syncState } from '../powersync/sync-health-state';

/** Whether to tell, before staff try, that what needs the server would fail now. */
export function useServerOutOfReach() {
    return computed(() => syncState.value.isNetworkMissing);
}
