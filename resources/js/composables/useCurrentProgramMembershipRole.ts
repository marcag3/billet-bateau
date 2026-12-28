import { useLiveQuery } from './useLiveQuery';
import { eq } from '@tanstack/db';
import type { MaybeRefOrGetter } from 'vue';
import { computed, toValue } from 'vue';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import type { ProgramUserOutput } from '../powersync/program-user.collection';
import { liveQueryRows } from '../powersync/live-query-casts';
import {
    isProgramOwner,
    resolveCurrentProgramMembershipRole,
} from '../utilities/program-membership';

/**
 * Live membership role for the authenticated user on a program (PowerSync / TanStack DB).
 */
export function useCurrentProgramMembershipRole(
    programId: MaybeRefOrGetter<string>,
) {
    const powersync = getAppPowerSyncContext();
    const programUsersCollection = powersync.collections.program_user;
    const currentUserId = powersync.currentUserIdRef;

    const programIdTrimmed = computed(() =>
        String(toValue(programId) ?? '').trim(),
    );

    const { data: programMemberships, isReady } = useLiveQuery(
        (queryBuilder) => {
            const col = programUsersCollection.value;
            const pid = programIdTrimmed.value;
            if (!col || pid.length === 0) {
                return undefined;
            }

            return queryBuilder
                .from({ m: col })
                .where(({ m }) => eq(m.program_id, pid));
        },
        [programUsersCollection, programIdTrimmed],
    );

    const role = computed((): string | null => {
        const memberships = liveQueryRows<ProgramUserOutput>(programMemberships.value);

        return memberships === null
            ? null
            : resolveCurrentProgramMembershipRole(memberships, programIdTrimmed.value, currentUserId.value);
    });

    const isOwner = computed(() => isProgramOwner(role.value));

    return {
        role,
        isOwner,
        /** Until then, an owner looks like someone without a role. */
        isReady,
        programMemberships,
    };
}
