import { useI18n } from 'vue-i18n';
import { ulid } from 'ulid';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';
import { controlPanelProductTitle, isControlPanelTripFinished } from '../utilities/control-panel-day-board';
import { formatSpokenTime, toIsoOrNull } from '../utilities/program-timezone-datetime';
import { canRestoreTrip, findTripVoyage, newTripVoyageId } from '../utilities/trip-voyage';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import type { VoyageOutput } from '../powersync/voyages.collection';

export type VoyagePivotInput = {
    boatIds: string[];
    guideIds: string[];
};

export type VoyageUpsertInput = {
    programId: string;
    tripId: string;
    waterRouteId: string;
    scheduledDepartureAt: string | null;
    status: string;
    startedAt: string | null;
    arrivedAt: string | null;
    cancellationReason?: string | null;
};

/** For a place that hides or moves the trip after the action: its notice then has a button to undo it. */
export type VoyageUndoInput = {
    /** Names the trip: several of these notices can be on screen. */
    caption: string;
    /** Runs after the undo, whether it worked or not. The focus was on the notice, which is gone. */
    showTrip: () => void;
};

export function useControlVoyageAdminOps() {
    const powersync = getAppPowerSyncContext();
    const { t, locale } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();

    /** Writes only what differs from the device, so a try after a failure adds nothing twice. */
    async function syncVoyagePivots(voyageId: string, pivots: VoyagePivotInput): Promise<void> {
        const voyageBoatCol = powersync.collections.voyage_boat.value;
        const voyageGuideCol = powersync.collections.voyage_guide.value;

        if (!voyageBoatCol || !voyageGuideCol) {
            throw new Error('Collections not ready.');
        }

        const savedBoats = voyageBoatCol.toArray.filter((row) => row.voyage_id === voyageId);
        const savedGuides = voyageGuideCol.toArray.filter((row) => row.voyage_id === voyageId);

        for (const row of savedBoats.filter(({ boat_id }) => !pivots.boatIds.includes(String(boat_id)))) {
            await voyageBoatCol.delete(row.id).isPersisted.promise;
        }

        for (const row of savedGuides.filter(({ guide_id }) => !pivots.guideIds.includes(String(guide_id)))) {
            await voyageGuideCol.delete(row.id).isPersisted.promise;
        }

        for (const boatId of pivots.boatIds) {
            if (savedBoats.some((row) => row.boat_id === boatId)) {
                continue;
            }
            await voyageBoatCol
                .insert({
                    id: ulid(),
                    voyage_id: voyageId,
                    boat_id: boatId,
                })
                .isPersisted.promise;
        }

        for (const guideId of pivots.guideIds) {
            if (savedGuides.some((row) => row.guide_id === guideId)) {
                continue;
            }
            await voyageGuideCol
                .insert({
                    id: ulid(),
                    voyage_id: voyageId,
                    guide_id: guideId,
                })
                .isPersisted.promise;
        }
    }

    async function createVoyage(
        input: VoyageUpsertInput,
        pivots?: VoyagePivotInput,
    ): Promise<string> {
        const voyagesCol = powersync.collections.voyages.value;
        if (!voyagesCol) {
            throw new Error('Collections not ready.');
        }

        const voyages = voyagesCol.toArray;
        if (findTripVoyage(voyages, input.tripId) != null) {
            throw new Error(t('programsControlAdmin.tripAlreadyHasVoyage'));
        }

        const voyageId = newTripVoyageId(voyages, input.tripId);
        await voyagesCol
            .insert({
                id: voyageId,
                program_id: input.programId,
                user_id: null,
                trip_id: input.tripId,
                water_route_id: input.waterRouteId,
                scheduled_departure_at: input.scheduledDepartureAt,
                started_at: input.startedAt,
                arrived_at: input.arrivedAt,
                status: input.status,
                cancellation_reason: input.cancellationReason ?? null,
            })
            .isPersisted.promise;

        if (pivots != null) {
            await syncVoyagePivots(voyageId, pivots);
        }

        void powersync.refreshOutboxSnapshot();
        return voyageId;
    }

    async function updateVoyage(
        voyageId: string,
        input: Partial<VoyageUpsertInput>,
        pivots?: VoyagePivotInput,
    ): Promise<void> {
        const voyagesCol = powersync.collections.voyages.value;
        if (!voyagesCol) {
            throw new Error('Collections not ready.');
        }

        await voyagesCol.update(voyageId, (draft) => {
            if (input.programId != null) {
                draft.program_id = input.programId;
            }
            if (input.tripId != null) {
                draft.trip_id = input.tripId;
            }
            if (input.waterRouteId != null) {
                draft.water_route_id = input.waterRouteId;
            }
            if (input.scheduledDepartureAt !== undefined) {
                draft.scheduled_departure_at = input.scheduledDepartureAt;
            }
            if (input.startedAt !== undefined) {
                draft.started_at = input.startedAt;
            }
            if (input.arrivedAt !== undefined) {
                draft.arrived_at = input.arrivedAt;
            }
            if (input.status != null) {
                draft.status = input.status;
            }
            if (input.cancellationReason !== undefined) {
                draft.cancellation_reason = input.cancellationReason;
            }
        }).isPersisted.promise;

        if (pivots != null) {
            await syncVoyagePivots(voyageId, pivots);
        }

        void powersync.refreshOutboxSnapshot();
    }

    async function deleteVoyage(voyageId: string): Promise<void> {
        const voyagesCol = powersync.collections.voyages.value;
        if (!voyagesCol) {
            throw new Error('Collections not ready.');
        }
        await voyagesCol.delete(voyageId).isPersisted.promise;
        void powersync.refreshOutboxSnapshot();
    }

    /** Returns whether the departure started. If not, staff were told why. */
    async function startDeparture(input: {
        trip: TripWithRelationsRow;
        existingVoyage: VoyageOutput | null;
        boatIds: string[];
        guideIds: string[];
        undo?: VoyageUndoInput;
    }): Promise<boolean> {
        const { undo } = input;
        const startedVoyageId = await runWithNotify(
            async () => {
                const voyagesCol = powersync.collections.voyages.value;
                if (!voyagesCol) {
                    throw new Error('Collections not ready.');
                }

                const waterRouteId = String(input.trip.water_route_id ?? '').trim();
                if (waterRouteId.length === 0) {
                    throw new Error(t('programsControl.missingWaterRoute'));
                }

                if (input.boatIds.length === 0) {
                    throw new Error(t('programsControl.boatsRequired'));
                }

                const programId = String(input.trip.program_id ?? '').trim();
                if (programId.length === 0) {
                    throw new Error(t('programsControl.missingProgram'));
                }

                // Another device, or a first try that failed halfway, may have changed or created it since.
                const voyage =
                    (input.existingVoyage && voyagesCol.get(input.existingVoyage.id)) ??
                    findTripVoyage(voyagesCol.toArray, String(input.trip.id));

                if (isControlPanelTripFinished(voyage)) {
                    throw new Error(t('programsControl.departureFinished'));
                }

                if (voyage?.status === 'underway') {
                    throw new Error(t('programsControl.departureAlreadyLeft'));
                }

                let voyageId = voyage?.id ?? '';
                if (voyageId.length === 0) {
                    voyageId = await createVoyage({
                        programId,
                        tripId: String(input.trip.id),
                        waterRouteId,
                        scheduledDepartureAt: null,
                        status: 'ready',
                        startedAt: null,
                        arrivedAt: null,
                    });
                } else {
                    await updateVoyage(voyageId, {
                        programId,
                        tripId: String(input.trip.id),
                        waterRouteId,
                    });
                }

                await syncVoyagePivots(voyageId, {
                    boatIds: input.boatIds,
                    guideIds: input.guideIds,
                });

                await updateVoyage(voyageId, {
                    status: 'underway',
                    startedAt: new Date().toISOString(),
                });

                return voyageId;
            },
            {
                successMessage: t('programsControl.departSuccess'),
                successAction: undo && {
                    label: t('programsControlAdmin.revertDepart'),
                    caption: undo.caption,
                    handler: (voyageId) => void revertDeparture(voyageId).then(undo.showTrip),
                },
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );

        return startedVoyageId !== undefined;
    }

    /** Returns whether the arrival is saved. If not, staff were told why. */
    async function markArrival(voyageId: string, undo?: VoyageUndoInput): Promise<boolean> {
        const isArrived = await runWithNotify(
            async () => {
                // Another device may have changed it while the dialog was open.
                if (powersync.collections.voyages.value?.get(voyageId)?.status !== 'underway') {
                    throw new Error(t('programsControl.arrivalNotOnWater'));
                }

                await updateVoyage(voyageId, {
                    status: 'completed',
                    arrivedAt: new Date().toISOString(),
                });

                return true;
            },
            {
                successMessage: t('programsControl.arriveSuccess'),
                successAction: undo && {
                    label: t('programsControlAdmin.revertArrive'),
                    caption: undo.caption,
                    handler: () => void revertArrival(voyageId).then(undo.showTrip),
                },
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );

        return isArrived === true;
    }

    async function revertDeparture(voyageId: string): Promise<void> {
        await runWithNotify(
            async () => {
                // It may have arrived since, here or on another device.
                const status = powersync.collections.voyages.value?.get(voyageId)?.status;
                if (status === 'completed') {
                    throw new Error(t('programsControl.revertDepartArrived'));
                }
                if (status !== 'underway') {
                    throw new Error(t('programsControl.arrivalNotOnWater'));
                }

                await updateVoyage(voyageId, {
                    status: 'ready',
                    startedAt: null,
                });
            },
            {
                successMessage: t('programsControlAdmin.revertDepartSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    async function revertArrival(voyageId: string): Promise<void> {
        await runWithNotify(
            async () => {
                // Another device may have undone it since.
                if (powersync.collections.voyages.value?.get(voyageId)?.status !== 'completed') {
                    throw new Error(t('programsControl.revertArriveGone'));
                }

                await updateVoyage(voyageId, {
                    status: 'underway',
                    arrivedAt: null,
                });
            },
            {
                successMessage: t('programsControlAdmin.revertArriveSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    async function addPassenger(voyageId: string, name: string): Promise<void> {
        await runWithNotify(
            async () => {
                const col = powersync.collections.passengers.value;
                if (!col) {
                    throw new Error('Collections not ready.');
                }
                await col
                    .insert({
                        id: ulid(),
                        voyage_id: voyageId,
                        name: name.trim(),
                        booking_id: null,
                        booking_ticket_id: null,
                        check_in_id: null,
                        notes: null,
                    })
                    .isPersisted.promise;
                void powersync.refreshOutboxSnapshot();
            },
            {
                successMessage: t('programsControl.passengerAdded'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    async function removePassenger(passengerId: string): Promise<void> {
        await runWithNotify(
            async () => {
                const col = powersync.collections.passengers.value;
                if (!col) {
                    throw new Error('Collections not ready.');
                }
                await col.delete(passengerId).isPersisted.promise;
                void powersync.refreshOutboxSnapshot();
            },
            {
                successMessage: t('programsControl.passengerRemoved'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    async function cancelTrip(input: {
        trip: TripWithRelationsRow;
        existingVoyage: VoyageOutput | null;
        timezone: string;
        /** Guests read it in their email. Empty when staff gave none. */
        reason: string;
    }): Promise<void> {
        const { trip, timezone } = input;
        const cancellationReason = input.reason || null;
        const departureTime = formatSpokenTime(
            toIsoOrNull(trip.scheduled_departure_at) ?? '',
            timezone,
            String(locale.value),
        );

        await runWithNotify(
            async () => {
                const waterRouteId = String(input.trip.water_route_id ?? '').trim();
                if (waterRouteId.length === 0) {
                    throw new Error(t('programsControl.missingWaterRoute'));
                }

                const programId = String(input.trip.program_id ?? '').trim();
                if (programId.length === 0) {
                    throw new Error(t('programsControl.missingProgram'));
                }

                // Another device may have changed it while the dialog was open.
                const voyage =
                    (input.existingVoyage &&
                        powersync.collections.voyages.value?.get(input.existingVoyage.id)) ??
                    input.existingVoyage;
                const voyageStatus = String(voyage?.status ?? '').trim();
                if (
                    voyageStatus === 'underway' ||
                    voyageStatus === 'completed' ||
                    voyageStatus === 'cancelled'
                ) {
                    throw new Error(t('programsControl.cancelTripBlocked'));
                }

                if (voyage == null) {
                    // The server deletes this voyage once the trip is restored. Until then, a draft shows
                    // the trip as scheduled, like before.
                    const voyageId = await createVoyage({
                        programId,
                        tripId: String(input.trip.id),
                        waterRouteId,
                        scheduledDepartureAt: null,
                        status: 'cancelled',
                        startedAt: null,
                        arrivedAt: null,
                        cancellationReason,
                    });
                    return { voyageId, restoredStatus: 'draft' };
                }

                await updateVoyage(voyage.id, { status: 'cancelled', cancellationReason });
                return { voyageId: voyage.id, restoredStatus: voyageStatus };
            },
            {
                successMessage: t('programsControl.cancelTripSuccess'),
                successAction: {
                    label: t('programsControl.uncancelTrip'),
                    caption: `${departureTime}, ${controlPanelProductTitle(trip)}`,
                    handler: (cancelled) => void uncancelTrip({ trip, timezone, ...cancelled }),
                },
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    async function uncancelTrip(input: {
        trip: TripWithRelationsRow;
        voyageId: string;
        timezone: string;
        /** The server knows it once the cancellation is synced. */
        restoredStatus?: string;
    }): Promise<void> {
        await runWithNotify(
            async () => {
                const voyagesCol = powersync.collections.voyages.value;
                if (!voyagesCol) {
                    throw new Error('Collections not ready.');
                }

                // Another device may have restored it since.
                const voyage = voyagesCol.get(input.voyageId);
                if (voyage?.status !== 'cancelled') {
                    throw new Error(t('programsControl.uncancelTripBlocked'));
                }

                if (!canRestoreTrip(input.trip, input.timezone, Date.now())) {
                    throw new Error(t('programsControl.uncancelTripDayOver'));
                }

                await updateVoyage(voyage.id, {
                    status: input.restoredStatus || voyage.cancelled_from_status || 'ready',
                    // The server clears it too, but this device may cancel again before it syncs.
                    cancellationReason: null,
                });
            },
            {
                successMessage: t('programsControl.uncancelTripSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return {
        createVoyage,
        updateVoyage,
        deleteVoyage,
        syncVoyagePivots,
        startDeparture,
        markArrival,
        revertDeparture,
        revertArrival,
        addPassenger,
        removePassenger,
        cancelTrip,
        uncancelTrip,
    };
}
