import { useLiveQuery as useTanstackLiveQuery, type ConditionalUseLiveQueryReturn } from '@tanstack/vue-db';
import type { Context, InitialQueryBuilder, QueryBuilder } from '@tanstack/db';
import { computed, type ComputedRef, type MaybeRefOrGetter } from 'vue';

type LiveQuery<TContext extends Context> = Omit<ConditionalUseLiveQueryReturn<TContext>, 'data' | 'state' | 'isLoading'> & {
    /**
     * `null` until the rows are loaded, and while the query function returns `undefined`: nobody knows them yet. Also
     * when they could not load: `failedLists` says so, and `AppFailedListsNotice` tells it above every page.
     */
    data: ComputedRef<ConditionalUseLiveQueryReturn<TContext>['data']['value'] | null>;
    /** The same fact as `data.value !== null`, for a computed that must not run again at each change of the rows. */
    isReady: ComputedRef<boolean>;
};

/**
 * The live query of TanStack DB, whose rows are `null` until they are loaded. Theirs are then `[]`, like an empty list,
 * and their `isReady` is also true when the query function returns `undefined`, because the program or the collection
 * is not there yet. Their `isLoading` is left out: it is also false when the rows could not load, which looks empty.
 */
export function useLiveQuery<TContext extends Context>(
    queryFn: (queryBuilder: InitialQueryBuilder) => QueryBuilder<TContext> | undefined | null,
    deps?: MaybeRefOrGetter<unknown>[],
): LiveQuery<TContext> {
    const { data, state: _state, isLoading: _isLoading, ...query } = useTanstackLiveQuery<TContext>(queryFn, deps);
    const isReady = computed(() => query.status.value === 'ready');

    return { ...query, data: computed(() => (isReady.value ? data.value : null)), isReady };
}
