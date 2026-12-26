import { useI18n } from 'vue-i18n';
import { ulid } from 'ulid';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';
import { controlPanelProductTitle } from '../utilities/control-panel-day-board';
import { formatSpokenTime, toIsoOrNull } from '../utilities/program-timezone-datetime';
import { findTripVoyage, newTripVoyageId, voyageActionBlock } from '../utilities/trip-voyage';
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

    /** The departures as they are now: another device may have changed them since the page or the dialog opened. */
    async function savedVoyages(): Promise<VoyageOutput[]> {
        const voyagesCol = powersync.collections.voyages.value;
        if (!voyagesCol) {
            throw new Error('Collections not ready.');
        }
        return voyagesCol.toArrayWhenReady();
    }

    async function savedVoyage(voyageId: string): Promise<VoyageOutput | null> {
        return (await savedVoyages()).find(({ id }) => id === voyageId) ?? null;
    }

    /** @param block Of `voyageActionBlock()`. */
    function assertPossible(block: string | null): void {
        if (block !== null) {
            throw new Error(t(block));
        }
    }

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

        const voyages = await voyagesCol.toArrayWhenReady();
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
        const voyage = await savedVoyage(voyageId);
        if (voyage === null) {
            return; // Another device deleted it.
        }
        assertPossible(voyageActionBlock(voyage, 'delete'));
        await voyagesCol.delete(voyageId).isPersisted.promise;
        void powersync.refreshOutboxSnapshot();
    }

    /** Returns whether the departure started. If not, staff were told why. */
    async function startDeparture(input: {
        trip: TripWithRelationsRow;
        /** On the page of one departure, which may not be the current one of the trip. */
        voyageId?: string;
        boatIds: string[];
        guideIds: string[];
        undo?: VoyageUndoInput;
    }): Promise<boolean> {
        const { undo } = input;
        const startedVoyageId = await runWithNotify(
            async () => {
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
                const voyage = findTripVoyage(await savedVoyages(), String(input.trip.id), input.voyageId);
                assertPossible(voyageActionBlock(voyage, 'depart'));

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
                assertPossible(voyageActionBlock(await savedVoyage(voyageId), 'arrive'));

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
                assertPossible(voyageActionBlock(await savedVoyage(voyageId), 'revertDeparture'));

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
                assertPossible(voyageActionBlock(await savedVoyage(voyageId), 'revertArrival'));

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

    async function cancelTrip(input: {
        trip: TripWithRelationsRow;
        /** On the page of one departure, which may not be the current one of the trip. */
        voyageId?: string;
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

                // Another device may have created or changed it while the dialog was open.
                const voyage = findTripVoyage(await savedVoyages(), String(input.trip.id), input.voyageId);
                assertPossible(voyageActionBlock(voyage, 'cancel'));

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
                return { voyageId: voyage.id, restoredStatus: voyage.status ?? undefined };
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
                const voyage = await savedVoyage(input.voyageId);
                const moment = { trip: input.trip, timezone: input.timezone, nowMs: Date.now() };
                assertPossible(voyageActionBlock(voyage, 'uncancel', moment));

                await updateVoyage(input.voyageId, {
                    status: input.restoredStatus || voyage?.cancelled_from_status || 'ready',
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
        cancelTrip,
        uncancelTrip,
    };
}
