import { useLiveQuery } from "@tanstack/vue-db";
import { eq } from "@tanstack/db";
import type { MaybeRefOrGetter } from "vue";
import { computed, toValue } from "vue";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";

/**
 * Live ticket types for a program (PowerSync / TanStack DB).
 */
export function useProgramTicketTypes(programId: MaybeRefOrGetter<string>) {
    const ticketTypesCollection = getAppPowerSyncContext().collections.ticket_types;
    const programIdTrimmed = computed(() => String(toValue(programId) ?? "").trim());

    return useLiveQuery(
        (queryBuilder) => {
            const col = ticketTypesCollection.value;
            const pid = programIdTrimmed.value;
            if (!col || pid.length === 0) {
                return undefined;
            }
            return queryBuilder
                .from({ tt: col })
                .where(({ tt }) => eq(tt.program_id, pid));
        },
        [ticketTypesCollection, programIdTrimmed],
    );
}
