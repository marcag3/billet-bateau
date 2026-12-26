import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import { findTripVoyage, voyageActionBlock } from '../utilities/trip-voyage';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';

export function useControlPanelSeatRelease() {
    const powersync = getAppPowerSyncContext();
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();

    /** Gives away the seats of guests who are not here. Checking one of them in later readmits them. */
    async function releaseSeats(trip: TripWithRelationsRow, ticketIds: string[]): Promise<void> {
        if (ticketIds.length === 0) {
            return;
        }

        await runWithNotify(
            async () => {
                const ticketsCol = powersync.collections.booking_tickets.value;
                const voyagesCol = powersync.collections.voyages.value;
                if (!ticketsCol || !voyagesCol) {
                    throw new Error('Collections not ready.');
                }

                // The trip may have left, or changed time, while the dialog was open.
                const voyage = findTripVoyage(await voyagesCol.toArrayWhenReady(), String(trip.id));
                const block = voyageActionBlock(voyage, 'releaseSeats', { trip, nowMs: Date.now() });
                if (block !== null) {
                    throw new Error(t(block));
                }

                const releasedAt = new Date().toISOString();
                await ticketsCol.update(ticketIds, (drafts) => {
                    for (const draft of drafts) {
                        draft.released_at = releasedAt;
                    }
                }).isPersisted.promise;

                void powersync.refreshOutboxSnapshot();
            },
            {
                successMessage: t('programsControl.seatsReleased', { count: ticketIds.length }),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return { releaseSeats };
}
