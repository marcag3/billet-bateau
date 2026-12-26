import type { ComputedRef, MaybeRefOrGetter } from 'vue';
import { computed, ref, toValue, watch } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { useCurrentProgramMembershipRole } from './useCurrentProgramMembershipRole';

/**
 * Whether the user owns the program, the rule of the server. False until the role is known.
 *
 * The role comes from the server, so a program created on this device has none until it is sent: while its
 * creation waits in the upload queue, its creator is its owner.
 */
export function useCanDeleteProgram(programId: MaybeRefOrGetter<string>): ComputedRef<boolean> {
    const { powerSyncDbRef } = getAppPowerSyncContext();
    const { isOwner } = useCurrentProgramMembershipRole(programId);
    const isCreationWaiting = ref(false);

    watch(
        [powerSyncDbRef, () => toValue(programId).trim()] as const,
        ([db, id], _previous, onCleanup) => {
            isCreationWaiting.value = false;
            const following = new AbortController();
            onCleanup(() => following.abort());

            db?.watch(
                `SELECT id FROM ps_crud
                WHERE data ->> '$.op' = 'PUT' AND data ->> '$.type' = 'programs' AND data ->> '$.id' = ?`,
                [id],
                {
                    onResult: (result) => {
                        if (!following.signal.aborted) {
                            isCreationWaiting.value = result.array.length > 0;
                        }
                    },
                    onError: (error) => {
                        console.error('Upload queue could not be read:', error);
                    },
                },
                { signal: following.signal },
            );
        },
        { immediate: true },
    );

    return computed(() => isOwner.value || isCreationWaiting.value);
}
