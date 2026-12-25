import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import type { PassengerOutput } from '../powersync/passengers.collection';
import { isControlPanelTripFinished } from '../utilities/control-panel-day-board';
import { canRemovePassenger } from '../utilities/control-panel-manifest';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';

export function useControlPanelUndoCheckIn() {
    const powersync = getAppPowerSyncContext();
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();

    function manifestCollections() {
        const { voyages, passengers, check_ins: checkIns } = powersync.collections;
        if (!voyages.value || !passengers.value || !checkIns.value) {
            throw new Error('Collections not ready.');
        }
        return { voyages: voyages.value, passengers: passengers.value, checkIns: checkIns.value };
    }

    /**
     * Takes them off the manifest, then their check-ins that nobody is left on: a check-in alone makes its
     * booking count as boarded.
     */
    async function deletePassengers(leaving: PassengerOutput[]): Promise<void> {
        const { passengers, checkIns } = manifestCollections();
        const savedCheckIns = await checkIns.toArrayWhenReady();

        for (const { id } of leaving) {
            await passengers.delete(id).isPersisted.promise;
        }

        // Read after the deletions: another device may have boarded the rest of the group meanwhile.
        const staying = await passengers.toArrayWhenReady();
        const isOn = (checkIn: (typeof savedCheckIns)[number]) => (passenger: PassengerOutput) =>
            passenger.check_in_id === checkIn.id ||
            (checkIn.booking_id !== null && passenger.booking_id === checkIn.booking_id);

        for (const checkIn of savedCheckIns) {
            if (leaving.some(isOn(checkIn)) && !staying.some(isOn(checkIn))) {
                await checkIns.delete(checkIn.id).isPersisted.promise;
            }
        }

        void powersync.refreshOutboxSnapshot();
    }

    async function undoCheckInForBooking(
        bookingId: string,
        passengers: PassengerOutput[],
    ): Promise<void> {
        const normalizedBookingId = bookingId.trim();
        if (normalizedBookingId.length === 0) {
            return;
        }

        await runWithNotify(
            () =>
                deletePassengers(
                    passengers.filter(
                        (passenger) => String(passenger.booking_id ?? '').trim() === normalizedBookingId,
                    ),
                ),
            {
                successMessage: t('programsControl.checkInUndone'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    /** Takes one person off the manifest, with or without a booking. */
    async function removePassenger(passengerId: string): Promise<void> {
        const hasBooking = powersync.collections.passengers.value?.get(passengerId)?.booking_id != null;

        await runWithNotify(
            async () => {
                const collections = manifestCollections();
                const [passengers, voyages] = await Promise.all([
                    collections.passengers.toArrayWhenReady(),
                    collections.voyages.toArrayWhenReady(),
                ]);

                // Another device may have changed the manifest or the departure while the dialog was open.
                const passenger = passengers.find((row) => row.id === passengerId);
                if (passenger === undefined) {
                    throw new Error(t('programsControl.passengerAlreadyRemoved'));
                }

                const voyage = voyages.find((row) => row.id === passenger.voyage_id) ?? null;
                if (!canRemovePassenger(voyage, passenger)) {
                    throw new Error(
                        isControlPanelTripFinished(voyage)
                            ? t('programsControl.departureFinished')
                            : t('programsControl.departureAlreadyLeft'),
                    );
                }

                await deletePassengers([passenger]);
            },
            {
                successMessage: hasBooking
                    ? t('programsControl.checkInUndone')
                    : t('programsControl.passengerRemoved'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return { undoCheckInForBooking, removePassenger };
}
