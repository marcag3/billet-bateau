import { useI18n } from 'vue-i18n';
import { ulid } from 'ulid';
import {
    againOnceCreated,
    NOTHING_TO_SAVE,
    readyCollection,
    writeLocally,
    writeTogether,
    type SavedChange,
    type WriteRow,
} from '../powersync/local-writes';
import { useChangeAnnouncement } from './useChangeAnnouncement';
import { controlPanelProductTitle } from '../utilities/control-panel-day-board';
import { formatSpokenTime, toIsoOrNull } from '../utilities/program-timezone-datetime';
import { goneIds } from '../utilities/gone-ids';
import { departureBoatsBlock, findTripVoyage, leftOutNote, newTripVoyageId, voyageActionBlock } from '../utilities/trip-voyage';
import { NothingLeftToDoError, UserFacingError } from '../utilities/user-facing-error';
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
    const { t, locale } = useI18n();
    const { saveAndAnnounce, saveUntilOver } = useChangeAnnouncement();

    /** The departures as they are now: another device may have changed them since the page or the dialog opened. */
    async function savedVoyages(): Promise<VoyageOutput[]> {
        return readyCollection('voyages').toArrayWhenReady();
    }

    async function savedVoyage(voyageId: string): Promise<VoyageOutput | null> {
        return (await savedVoyages()).find(({ id }) => id === voyageId) ?? null;
    }

    /** @param block Of `voyageActionBlock()`. */
    function assertPossible(block: string | null): void {
        if (block !== null) {
            throw new NothingLeftToDoError(t(block));
        }
    }

    async function savedPivots() {
        const [boats, guides] = await Promise.all([
            readyCollection('voyage_boat').toArrayWhenReady(),
            readyCollection('voyage_guide').toArrayWhenReady(),
        ]);

        return { boats, guides };
    }

    /** Null when the device cannot load them: the server then has the last word. */
    async function existingIds(name: 'boats' | 'guides'): Promise<string[] | null> {
        const collection = readyCollection(name);
        try {
            return (await collection.toArrayWhenReady()).map(({ id }) => String(id));
        } catch {
            return null;
        }
    }

    /**
     * The chosen boats and guides that are gone: the server refuses the whole action for one. The form says it too, but
     * one may go just after.
     */
    async function goneAssignments({ boatIds = [], guideIds = [] }: Partial<VoyagePivotInput>): Promise<VoyagePivotInput> {
        const [existingBoatIds, existingGuideIds] = await Promise.all([existingIds('boats'), existingIds('guides')]);

        return { boatIds: goneIds(boatIds, existingBoatIds), guideIds: goneIds(guideIds, existingGuideIds) };
    }

    function assertNoneGone(gone: VoyagePivotInput): void {
        if (gone.boatIds.length + gone.guideIds.length > 0) {
            throw new UserFacingError(t('common.choicesGone'));
        }
    }

    /**
     * Writes only what differs from the device: another one may have assigned the same boat or guide. Without a list, the
     * boats or the guides stay as they are.
     *
     * @param saved Of `savedPivots()`.
     */
    function syncVoyagePivots(
        write: WriteRow,
        voyageId: string,
        pivots: Partial<VoyagePivotInput>,
        saved: Awaited<ReturnType<typeof savedPivots>>,
    ): void {
        const savedBoats = saved.boats.filter((row) => row.voyage_id === voyageId);
        const savedGuides = saved.guides.filter((row) => row.voyage_id === voyageId);
        const boatIds = pivots.boatIds ?? savedBoats.map((row) => String(row.boat_id));
        const guideIds = pivots.guideIds ?? savedGuides.map((row) => String(row.guide_id));

        for (const row of savedBoats.filter(({ boat_id }) => !boatIds.includes(String(boat_id)))) {
            write('voyage_boat', (voyageBoat) => voyageBoat.delete(row.id));
        }

        for (const row of savedGuides.filter(({ guide_id }) => !guideIds.includes(String(guide_id)))) {
            write('voyage_guide', (voyageGuide) => voyageGuide.delete(row.id));
        }

        for (const boatId of boatIds) {
            if (savedBoats.some((row) => row.boat_id === boatId)) {
                continue;
            }
            write('voyage_boat', (voyageBoat) =>
                voyageBoat.insert({
                    id: ulid(),
                    voyage_id: voyageId,
                    boat_id: boatId,
                }),
            );
        }

        for (const guideId of guideIds) {
            if (savedGuides.some((row) => row.guide_id === guideId)) {
                continue;
            }
            write('voyage_guide', (voyageGuide) =>
                voyageGuide.insert({
                    id: ulid(),
                    voyage_id: voyageId,
                    guide_id: guideId,
                }),
            );
        }
    }

    /** What a new departure takes from its trip. */
    function voyageFieldsOf(
        trip: Pick<TripWithRelationsRow, 'id' | 'program_id' | 'water_route_id'>,
    ): Pick<VoyageUpsertInput, 'programId' | 'tripId' | 'waterRouteId'> {
        const waterRouteId = String(trip.water_route_id ?? '').trim();
        if (waterRouteId.length === 0) {
            throw new UserFacingError(t('programsControl.missingWaterRoute'));
        }

        const programId = String(trip.program_id ?? '').trim();
        if (programId.length === 0) {
            throw new UserFacingError(t('programsControl.missingProgram'));
        }

        return { programId, tripId: String(trip.id), waterRouteId };
    }

    /**
     * Creates the departure of a trip, ready for its first guest unless `input` says otherwise.
     *
     * @param voyages Every departure that the device has.
     * @returns Its id.
     */
    function insertVoyage(
        write: WriteRow,
        voyages: readonly VoyageOutput[],
        input: ReturnType<typeof voyageFieldsOf> & Partial<VoyageUpsertInput>,
    ): string {
        if (findTripVoyage(voyages, input.tripId) != null) {
            throw new UserFacingError(t('programsControlAdmin.tripAlreadyHasVoyage'));
        }

        const voyageId = newTripVoyageId(voyages, input.tripId);
        write('voyages', (collection) =>
            collection.insert(
                {
                    id: voyageId,
                    program_id: input.programId,
                    user_id: null,
                    trip_id: input.tripId,
                    water_route_id: input.waterRouteId,
                    scheduled_departure_at: input.scheduledDepartureAt ?? null,
                    started_at: input.startedAt ?? null,
                    arrived_at: input.arrivedAt ?? null,
                    status: input.status ?? 'ready',
                    cancellation_reason: input.cancellationReason ?? null,
                },
                // The id of the departure is the one of its trip. This one tells the server which of the departures
                // created for the trip this device means, once another device deleted or created one.
                { metadata: { creation_id: ulid() } },
            ),
        );

        return voyageId;
    }

    /** Creates the departure of a trip with its boats and guides. */
    async function createVoyage(
        input: Parameters<typeof insertVoyage>[2],
        pivots: VoyagePivotInput,
    ): Promise<SavedChange<string>> {
        return againOnceCreated(async () => {
            const [voyages, saved, gone] = await Promise.all([savedVoyages(), savedPivots(), goneAssignments(pivots)]);
            assertNoneGone(gone);

            return writeTogether((write) => {
                const voyageId = insertVoyage(write, voyages, input);
                syncVoyagePivots(write, voyageId, pivots, saved);

                return voyageId;
            });
        });
    }

    function changeVoyage(write: WriteRow, voyageId: string, input: Partial<VoyageUpsertInput>): void {
        write('voyages', (voyages) =>
            voyages.update(voyageId, (draft) => {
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
            }),
        );
    }

    /**
     * Saves what changed in a departure, its boats and its guides. Throws once it is over: its form locks only when the
     * device has saved it.
     */
    async function updateVoyage(
        voyageId: string,
        input: Partial<VoyageUpsertInput>,
        pivots: Partial<VoyagePivotInput>,
    ): Promise<SavedChange> {
        const [saved, gone] = await Promise.all([savedPivots(), goneAssignments(pivots)]);
        assertPossible(voyageActionBlock(await savedVoyage(voyageId), 'edit'));
        assertNoneGone(gone);

        return writeTogether((write) => {
            changeVoyage(write, voyageId, input);
            syncVoyagePivots(write, voyageId, pivots, saved);
        });
    }

    /**
     * @param seenPassengerIds The boardings that staff were told about. The server keeps the departure for any other,
     *                         which another device sent.
     */
    async function deleteVoyage(voyageId: string, seenPassengerIds: string[]): Promise<SavedChange> {
        const voyage = await savedVoyage(voyageId);
        if (voyage === null) {
            return NOTHING_TO_SAVE; // Another device deleted it.
        }
        assertPossible(voyageActionBlock(voyage, 'delete'));
        return writeLocally('voyages', (voyages) =>
            voyages.delete(voyageId, { metadata: { seen_passenger_ids: seenPassengerIds } }),
        );
    }

    /**
     * Leaves without the boats and the guides that are gone, and says so: staff are on the dock. At least one boat is left.
     *
     * @returns Whether the departure started. If not, staff were told why.
     */
    async function startDeparture(input: {
        trip: TripWithRelationsRow;
        /** On the page of one departure, which may not be the current one of the trip. */
        voyageId?: string;
        boatIds: string[];
        guideIds: string[];
        undo?: VoyageUndoInput;
    }): Promise<boolean> {
        const { undo } = input;
        const started = await saveAndAnnounce(
            () =>
                againOnceCreated(async () => {
                    const voyageFields = voyageFieldsOf(input.trip);
                    const [voyages, saved, gone] = await Promise.all([savedVoyages(), savedPivots(), goneAssignments(input)]);
                    // Another device may have changed or created it since.
                    const voyage = findTripVoyage(voyages, String(input.trip.id), input.voyageId);
                    assertPossible(voyageActionBlock(voyage, 'depart'));

                    const boatIds = input.boatIds.filter((id) => !gone.boatIds.includes(id));
                    const guideIds = input.guideIds.filter((id) => !gone.guideIds.includes(id));
                    const boatsBlock = departureBoatsBlock(input.boatIds, boatIds);
                    if (boatsBlock !== null) {
                        throw new UserFacingError(t(boatsBlock));
                    }

                    return writeTogether((write) => {
                        const voyageId = voyage?.id ?? insertVoyage(write, voyages, voyageFields);
                        if (voyage !== null) {
                            changeVoyage(write, voyageId, voyageFields);
                        }
                        syncVoyagePivots(write, voyageId, { boatIds, guideIds }, saved);
                        changeVoyage(write, voyageId, { status: 'underway', startedAt: new Date().toISOString() });

                        return { voyageId, gone };
                    });
                }),
            {
                kind: 'saved',
                done: t('programsControl.departSuccess'),
                note: ({ gone }) => leftOutNote(t, gone.boatIds.length, gone.guideIds.length),
                action: undo && {
                    label: t('programsControlAdmin.revertDepart'),
                    caption: undo.caption,
                    handler: ({ voyageId }) => void revertDeparture(voyageId).then(undo.showTrip),
                },
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );

        return started !== undefined;
    }

    /** Returns whether the arrival is saved. If not, staff were told why. */
    async function markArrival(voyageId: string, undo?: VoyageUndoInput): Promise<boolean> {
        const isArrived = await saveAndAnnounce(
            async () => {
                assertPossible(voyageActionBlock(await savedVoyage(voyageId), 'arrive'));

                return writeTogether((write) => {
                    changeVoyage(write, voyageId, { status: 'completed', arrivedAt: new Date().toISOString() });

                    return true;
                });
            },
            {
                kind: 'saved',
                done: t('programsControl.arriveSuccess'),
                action: undo && {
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
        await saveAndAnnounce(
            async () => {
                assertPossible(voyageActionBlock(await savedVoyage(voyageId), 'revertDeparture'));

                return writeTogether((write) => changeVoyage(write, voyageId, { status: 'ready', startedAt: null }));
            },
            {
                kind: 'saved',
                done: t('programsControlAdmin.revertDepartSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    async function revertArrival(voyageId: string): Promise<void> {
        await saveAndAnnounce(
            async () => {
                assertPossible(voyageActionBlock(await savedVoyage(voyageId), 'revertArrival'));

                return writeTogether((write) => changeVoyage(write, voyageId, { status: 'underway', arrivedAt: null }));
            },
            {
                kind: 'saved',
                done: t('programsControlAdmin.revertArriveSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    /** Returns whether its question can close: it is saved, or the trip can no longer be cancelled. Staff were told which. */
    async function cancelTrip(input: {
        trip: TripWithRelationsRow;
        /** On the page of one departure, which may not be the current one of the trip. */
        voyageId?: string;
        timezone: string;
        /** Guests read it in their email. Empty when staff gave none. */
        reason: string;
    }): Promise<boolean> {
        const { trip, timezone } = input;
        const cancellationReason = input.reason || null;
        const departureTime = formatSpokenTime(
            toIsoOrNull(trip.scheduled_departure_at) ?? '',
            timezone,
            String(locale.value),
        );

        return saveUntilOver(
            () =>
                againOnceCreated(async () => {
                    const voyageFields = voyageFieldsOf(trip);

                    // Another device may have created or changed it while the dialog was open.
                    const voyages = await savedVoyages();
                    const voyage = findTripVoyage(voyages, String(input.trip.id), input.voyageId);
                    assertPossible(voyageActionBlock(voyage, 'cancel'));

                    if (voyage == null) {
                        // The server deletes this voyage once the trip is restored. Until then, a draft shows
                        // the trip as scheduled, like before.
                        return writeTogether((write) => ({
                            voyageId: insertVoyage(write, voyages, { ...voyageFields, status: 'cancelled', cancellationReason }),
                            restoredStatus: 'draft' as string | undefined,
                        }));
                    }

                    return writeTogether((write) => {
                        changeVoyage(write, voyage.id, { status: 'cancelled', cancellationReason });

                        return { voyageId: voyage.id, restoredStatus: voyage.status ?? undefined };
                    });
                }),
            {
                kind: 'cancelled',
                done: t('programsControl.cancelTripSuccess'),
                action: {
                    label: t('programsControl.uncancelTrip'),
                    caption: `${departureTime}, ${controlPanelProductTitle(trip)}`,
                    handler: (saved) => void uncancelTrip({ trip, timezone, ...saved }),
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
        await saveAndAnnounce(
            async () => {
                const voyage = await savedVoyage(input.voyageId);
                const moment = { trip: input.trip, timezone: input.timezone, nowMs: Date.now() };
                assertPossible(voyageActionBlock(voyage, 'uncancel', moment));

                return writeTogether((write) =>
                    changeVoyage(write, input.voyageId, {
                        status: input.restoredStatus || voyage?.cancelled_from_status || 'ready',
                        // The server clears it too, but this device may cancel again before it syncs.
                        cancellationReason: null,
                    }),
                );
            },
            {
                kind: 'saved',
                done: t('programsControl.uncancelTripSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return {
        voyageFieldsOf,
        insertVoyage,
        createVoyage,
        updateVoyage,
        deleteVoyage,
        startDeparture,
        markArrival,
        revertDeparture,
        revertArrival,
        cancelTrip,
        uncancelTrip,
    };
}
