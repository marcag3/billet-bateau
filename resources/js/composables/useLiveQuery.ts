import { useLiveQuery as useTanstackLiveQuery } from '@tanstack/vue-db';
import { computed } from 'vue';

/**
 * The live query of TanStack DB, with an `isReady` that is true only once the rows are loaded. Theirs is also true
 * when the query function returns `undefined`, because the program or the collection is not there yet.
 */
export const useLiveQuery = ((...args: Parameters<typeof useTanstackLiveQuery>) => {
    const query = useTanstackLiveQuery(...args);

    return { ...query, isReady: computed(() => query.status.value === 'ready') };
}) as typeof useTanstackLiveQuery;
