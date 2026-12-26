import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';

export function useControlPanelSeatRelease() {
    const powersync = getAppPowerSyncContext();
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();

    /** Gives away the seats of guests who are not here. Checking one of them in later readmits them. */
    async function releaseSeats(ticketIds: string[]): Promise<void> {
        if (ticketIds.length === 0) {
            return;
        }

        await runWithNotify(
            async () => {
                const ticketsCol = powersync.collections.booking_tickets.value;
                if (!ticketsCol) {
                    throw new Error('Collections not ready.');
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
