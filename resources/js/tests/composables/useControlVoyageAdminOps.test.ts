import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { useControlVoyageAdminOps } from '../../composables/useControlVoyageAdminOps';
import { appPowerSyncSchema } from '../../powersync/app.powersync-schema';
import type { TripWithRelationsRow } from '../../powersync/joined-queries';
import { saveAction } from '../mocks/in-memory-transactor';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, notify: vi.fn() }));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ locale: { value: 'fr' }, t: (key: string) => key }),
}));
vi.mock('quasar', () => ({ useQuasar: () => ({ notify: mocks.notify }) }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

type Row = Record<string, unknown>;

const trip = { id: 'trip-1', program_id: 'program-1', water_route_id: 'route-1' } as unknown as TripWithRelationsRow;

function useCollections(rows: { voyages?: Row[]; voyage_boat?: Row[]; voyage_guide?: Row[] } = {}) {
    const collections = {
        voyages: localCollection(rows.voyages),
        voyage_boat: localCollection(rows.voyage_boat),
        voyage_guide: localCollection(rows.voyage_guide),
    };
    const crew = {
        boats: localCollection(['boat-1', 'boat-2', 'boat-3'].map((id) => ({ id }))),
        guides: localCollection([{ id: 'guide-1' }]),
    };
    mocks.context = {
        collections: Object.fromEntries(
            Object.entries({ ...collections, ...crew }).map(([name, collection]) => [name, shallowRef(collection)]),
        ),
        powerSyncDbRef: shallowRef({
            getAll: async (sql: string) => (/FROM voyage_boat /.test(sql) ? heldBoats : []),
        }),
    };
    return collections;
}

/** What the local database holds, that the list of this tab may not have yet. */
let heldBoats: Row[] = [];

/** The device refuses the next action, once it was shown on screen. */
const refuseNext = () => saveAction.mockRejectedValueOnce(new Error('disk full'));

const depart = (input: Partial<Parameters<ReturnType<typeof useControlVoyageAdminOps>['startDeparture']>[0]> = {}) =>
    useControlVoyageAdminOps().startDeparture({
        trip,
        boatIds: ['boat-1', 'boat-2'],
        guideIds: ['guide-1'],
        ...input,
    });

const boatsOf = (collections: ReturnType<typeof useCollections>) =>
    collections.voyage_boat.toArray.map((row) => [row.voyage_id, row.boat_id]).sort();

describe('startDeparture', () => {
    beforeEach(() => mocks.notify.mockReset());

    it('says that the departure started', async () => {
        const collections = useCollections();

        expect(await depart()).toBe(true);

        expect(collections.voyages.toArray).toMatchObject([{ id: 'trip-1', status: 'underway' }]);
        expect(mocks.notify.mock.lastCall?.[0]).toMatchObject({ type: 'positive' });
    });

    it('names each creation, so that the server knows which departure of the trip the device means', async () => {
        const creationIds: unknown[] = [];
        for (let creation = 1; creation <= 2; creation++) {
            const insert = vi.spyOn(useCollections().voyages, 'insert');
            await depart();
            creationIds.push((insert.mock.lastCall?.[1]?.metadata as { creation_id: string }).creation_id);
        }

        expect(creationIds).toEqual([expect.stringMatching(/^[0-9A-Z]{26}$/), expect.stringMatching(/^[0-9A-Z]{26}$/)]);
        expect(creationIds[0]).not.toBe(creationIds[1]);
        expect(appPowerSyncSchema.props.voyages.trackMetadata).toBe(true);
    });

    it.each([
        ['at the second boat', ({ voyage_boat }: ReturnType<typeof useCollections>) => {
            const { insert } = voyage_boat;
            vi.spyOn(voyage_boat, 'insert')
                .mockImplementationOnce(insert)
                .mockImplementationOnce(() => {
                    throw new Error('disk full');
                });
        }],
        ['once everything was shown', refuseNext],
    ])('leaves nothing on the device when it stops %s, and a second try starts over', async (_when, stop) => {
        const collections = useCollections();
        stop(collections);

        expect(await depart()).toBe(false);

        expect(Object.values(collections).map(({ size }) => size)).toEqual([0, 0, 0]);
        expect(mocks.notify.mock.calls).toEqual([[{ type: 'negative', message: 'programsControl.errorGeneric' }]]);

        expect(await depart({ boatIds: ['boat-2', 'boat-3'] })).toBe(true);

        expect(collections.voyages.toArray).toMatchObject([{ id: 'trip-1', status: 'underway' }]);
        expect(boatsOf(collections)).toEqual([
            ['trip-1', 'boat-2'],
            ['trip-1', 'boat-3'],
        ]);
        expect(collections.voyage_guide.size).toBe(1);
    });

    it('leaves out a boat and a guide that are gone, as the server would refuse the whole departure', async () => {
        const collections = useCollections();

        expect(await depart({ boatIds: ['gone', 'boat-2'], guideIds: ['gone'] })).toBe(true);

        expect(collections.voyages.toArray).toMatchObject([{ status: 'underway' }]);
        expect(boatsOf(collections)).toEqual([['trip-1', 'boat-2']]);
        expect(collections.voyage_guide.size).toBe(0);
        expect(mocks.notify.mock.calls).toMatchObject([
            [{ type: 'positive', message: 'programsControl.departSuccess programsControl.leftOut' }],
        ]);
    });

    it.each([
        { boatIds: [], message: 'programsControl.boatsRequired' },
        { boatIds: ['gone', 'gone-too'], message: 'programsControl.boatsGone' },
    ])('refuses without a boat that exists: $boatIds', async ({ boatIds, message }) => {
        const collections = useCollections({ voyages: [{ id: 'trip-1', trip_id: 'trip-1', status: 'ready' }] });

        expect(await depart({ boatIds })).toBe(false);

        expect(collections.voyages.toArray).toMatchObject([{ status: 'ready' }]);
        expect(collections.voyage_boat.size).toBe(0);
        expect(mocks.notify.mock.calls).toEqual([[{ type: 'negative', message }]]);
    });

    it('departs with what staff chose when the device cannot load its boats and guides', async () => {
        const collections = useCollections();
        for (const name of ['boats', 'guides']) {
            const { collection, fail } = loadingCollection([]);
            fail();
            Object.assign(mocks.context.collections as object, { [name]: shallowRef(collection) });
        }

        expect(await depart()).toBe(true);

        expect(boatsOf(collections)).toEqual([
            ['trip-1', 'boat-1'],
            ['trip-1', 'boat-2'],
        ]);
        expect(collections.voyage_guide.size).toBe(1);
    });

    it('replaces the boats of this voyage only', async () => {
        const voyage = { id: 'voyage-1', trip_id: 'trip-1', status: 'ready' };
        const collections = useCollections({
            voyages: [voyage],
            voyage_boat: [
                { id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'boat-1' },
                { id: 'vb-9', voyage_id: 'voyage-9', boat_id: 'boat-9' },
            ],
        });

        await depart({ voyageId: voyage.id, boatIds: ['boat-2'] });

        expect(boatsOf(collections)).toEqual([
            ['voyage-1', 'boat-2'],
            ['voyage-9', 'boat-9'],
        ]);
    });

    it.each([
        ['underway', 'programsControl.departureAlreadyLeft'],
        ['completed', 'programsControl.departureFinished'],
        ['cancelled', 'programsControl.departureFinished'],
    ])('leaves a voyage that is %s on another device since the dialog opened', async (status, message) => {
        const collections = useCollections({
            voyages: [{ id: 'trip-1', trip_id: 'trip-1', status, started_at: 'earlier' }],
        });

        // Whatever became of the boats.
        expect(await depart({ boatIds: ['gone'] })).toBe(false);

        expect(collections.voyages.toArray).toMatchObject([{ status, started_at: 'earlier' }]);
        expect(collections.voyage_boat.size).toBe(0);
        expect(mocks.notify.mock.calls).toEqual([[{ type: 'negative', message }]]);
    });
});

describe('markArrival', () => {
    beforeEach(() => mocks.notify.mockReset());

    it('says that the arrival is saved', async () => {
        const collections = useCollections({ voyages: [{ id: 'voyage-1', status: 'underway' }] });

        expect(await useControlVoyageAdminOps().markArrival('voyage-1')).toBe(true);

        expect(collections.voyages.toArray).toMatchObject([{ status: 'completed', arrived_at: expect.any(String) }]);
    });

    it('says that it failed when the device refuses it', async () => {
        useCollections({ voyages: [{ id: 'voyage-1', status: 'underway' }] });
        refuseNext();

        expect(await useControlVoyageAdminOps().markArrival('voyage-1')).toBe(false);

        expect(mocks.notify.mock.calls).toEqual([[{ type: 'negative', message: 'programsControl.errorGeneric' }]]);
    });

    it.each(['completed', 'ready'])('leaves a voyage that is %s on another device meanwhile', async (status) => {
        const collections = useCollections({ voyages: [{ id: 'voyage-1', status, arrived_at: 'earlier' }] });

        expect(await useControlVoyageAdminOps().markArrival('voyage-1')).toBe(false);

        expect(collections.voyages.toArray).toMatchObject([{ status, arrived_at: 'earlier' }]);
        expect(mocks.notify.mock.calls).toEqual([
            [{ type: 'negative', message: 'programsControl.arrivalNotOnWater' }],
        ]);
    });
});

describe('cancelTrip, then the button of its notice', () => {
    const TIMEZONE = 'America/Toronto';
    const lateTrip = { ...trip, scheduled_departure_at: '2026-06-15T18:00:00Z', product_name: 'Rabaska' } as TripWithRelationsRow;

    beforeEach(() => {
        mocks.notify.mockReset();
        vi.useFakeTimers({ now: new Date('2026-06-15T18:15:00Z') });
    });

    afterEach(() => vi.useRealTimers());

    async function cancel({ voyageId, reason = '' }: { voyageId?: string; reason?: string } = {}) {
        await useControlVoyageAdminOps().cancelTrip({
            trip: lateTrip,
            voyageId,
            timezone: TIMEZONE,
            reason,
        });
        const notice = mocks.notify.mock.lastCall?.[0];
        mocks.notify.mockClear();
        const restore = async () => {
            notice.actions[0].handler();
            await vi.waitFor(() => expect(mocks.notify).toHaveBeenCalledOnce());
        };
        return { notice, restore };
    }

    it('names the trip and offers to restore it', async () => {
        useCollections();

        const { notice } = await cancel();

        expect(notice).toMatchObject({
            type: 'positive',
            message: 'programsControl.cancelTripSuccess',
            caption: '14 h, Rabaska',
            actions: [{ label: 'programsControl.uncancelTrip' }, { 'aria-label': 'common.close' }],
        });
    });

    it.each(['ready', 'draft'])('gives a voyage back the status it had: %s', async (status) => {
        const voyage = { id: 'voyage-1', trip_id: 'trip-1', status };
        const collections = useCollections({ voyages: [voyage] });

        const { restore } = await cancel();
        expect(collections.voyages.toArray).toMatchObject([{ status: 'cancelled' }]);
        await restore();

        expect(collections.voyages.toArray).toMatchObject([{ status }]);
        expect(mocks.notify.mock.lastCall?.[0]).toMatchObject({ type: 'positive' });
    });

    it('shows as scheduled again a trip that had no voyage', async () => {
        const collections = useCollections();

        const { restore } = await cancel();
        await restore();

        expect(collections.voyages.toArray).toMatchObject([{ id: 'trip-1', status: 'draft' }]);
    });

    it.each([null, { id: 'voyage-1', trip_id: 'trip-1', status: 'ready' }])(
        'saves the reason with the cancellation, and forgets it once restored',
        async (voyage) => {
            const collections = useCollections({ voyages: voyage ? [voyage] : [] });

            const { restore } = await cancel({ reason: 'Vents trop forts' });
            expect(collections.voyages.toArray).toMatchObject([
                { status: 'cancelled', cancellation_reason: 'Vents trop forts' },
            ]);
            await restore();

            expect(collections.voyages.toArray).toMatchObject([{ cancellation_reason: null }]);
        },
    );

    it('leaves a voyage that another device changed meanwhile', async () => {
        const collections = useCollections();
        const { restore } = await cancel();
        collections.voyages.update('trip-1', (draft) => {
            draft.status = 'underway';
        });

        await restore();

        expect(collections.voyages.toArray).toMatchObject([{ status: 'underway' }]);
        expect(mocks.notify.mock.calls).toEqual([
            [{ type: 'negative', message: 'programsControl.uncancelTripBlocked' }],
        ]);
    });

    it('refuses once the day of the trip is over', async () => {
        const collections = useCollections();
        const { restore } = await cancel();
        vi.setSystemTime('2026-06-16T04:00:00Z');

        await restore();

        expect(collections.voyages.toArray).toMatchObject([{ status: 'cancelled' }]);
        expect(mocks.notify.mock.calls).toEqual([
            [{ type: 'negative', message: 'programsControl.uncancelTripDayOver' }],
        ]);
    });

    it.each([
        ['ready', 'positive', 'programsControl.cancelTripSuccess', 'cancelled'],
        ['underway', 'negative', 'programsControl.cancelTripBlocked', 'underway'],
    ])(
        'reaches the departure that another device created while the dialog was open: %s',
        async (status, type, message, saved) => {
            const collections = useCollections({ voyages: [{ id: 'elsewhere', trip_id: 'trip-1', status }] });

            const { notice } = await cancel();

            expect(notice).toMatchObject({ type, message });
            expect(collections.voyages.toArray).toMatchObject([{ id: 'elsewhere', status: saved }]);
        },
    );

    it('cancels the departure of the page, even when it is not the current one of the trip', async () => {
        const collections = useCollections({
            voyages: [
                { id: 'current', trip_id: 'trip-1', status: 'ready' },
                { id: 'shown', trip_id: 'trip-1', status: 'draft' },
            ],
        });

        await cancel({ voyageId: 'shown' });

        expect(collections.voyages.get('shown')).toMatchObject({ status: 'cancelled' });
        expect(collections.voyages.get('current')).toMatchObject({ status: 'ready' });
    });

    it('offers nothing when the cancellation fails', async () => {
        useCollections();
        refuseNext();

        const { notice } = await cancel();

        expect(notice).toEqual({ type: 'negative', message: 'programsControl.errorGeneric' });
    });
});

describe('undoing a departure or an arrival', () => {
    const showTrip = vi.fn();
    const undo = { caption: '14 h, Rabaska', showTrip };

    beforeEach(() => {
        mocks.notify.mockReset();
        showTrip.mockReset();
    });

    /** Clears the notices, and returns the last one. */
    function takeNotice() {
        const notice = mocks.notify.mock.lastCall?.[0];
        mocks.notify.mockClear();
        return notice;
    }

    async function clickUndo(notice: { actions: { handler: () => void }[] }): Promise<void> {
        notice.actions[0].handler();
        await vi.waitFor(() => expect(showTrip).toHaveBeenCalledOnce());
    }

    it('takes a trip back to boarding from the notice of its departure, with its boats and guides', async () => {
        const collections = useCollections({ voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status: 'ready' }] });
        await depart({ undo });
        const notice = takeNotice();
        expect(notice).toMatchObject({
            message: 'programsControl.departSuccess',
            caption: '14 h, Rabaska',
            actions: [{ label: 'programsControlAdmin.revertDepart' }, { 'aria-label': 'common.close' }],
        });

        await clickUndo(notice);

        expect(collections.voyages.toArray).toMatchObject([{ id: 'voyage-1', status: 'ready', started_at: null }]);
        expect(collections.voyage_boat.size).toBe(2);
        expect(collections.voyage_guide.size).toBe(1);
        expect(takeNotice()).toMatchObject({ type: 'positive', message: 'programsControlAdmin.revertDepartSuccess' });
    });

    it('takes a voyage back on the water from the notice of its arrival', async () => {
        const collections = useCollections({
            voyages: [{ id: 'voyage-1', status: 'underway', started_at: 'earlier' }],
        });
        await useControlVoyageAdminOps().markArrival('voyage-1', undo);
        const notice = takeNotice();
        expect(notice).toMatchObject({
            caption: '14 h, Rabaska',
            actions: [{ label: 'programsControlAdmin.revertArrive' }, {}],
        });

        await clickUndo(notice);

        expect(collections.voyages.toArray).toMatchObject([
            { status: 'underway', started_at: 'earlier', arrived_at: null },
        ]);
    });

    it('counts a double click on the button once', async () => {
        useCollections();
        await depart({ undo });
        const notice = takeNotice();

        notice.actions[0].handler();
        await clickUndo(notice);

        expect(mocks.notify.mock.calls).toMatchObject([[{ type: 'positive' }]]);
    });

    it('offers no button where the voyage itself has one', async () => {
        useCollections();

        await depart();

        expect(takeNotice().actions).toBeUndefined();
    });

    it.each([
        ['completed', 'programsControl.revertDepartArrived'],
        ['ready', 'programsControl.arrivalNotOnWater'],
        ['cancelled', 'programsControl.arrivalNotOnWater'],
    ])('leaves a departure whose voyage is %s meanwhile', async (status, message) => {
        const collections = useCollections({ voyages: [{ id: 'voyage-1', status, started_at: 'earlier' }] });

        await useControlVoyageAdminOps().revertDeparture('voyage-1');

        expect(collections.voyages.toArray).toMatchObject([{ status, started_at: 'earlier' }]);
        expect(mocks.notify.mock.calls).toEqual([[{ type: 'negative', message }]]);
    });

    it.each(['underway', 'ready', 'cancelled'])(
        'leaves an arrival whose voyage is %s meanwhile',
        async (status) => {
            const collections = useCollections({ voyages: [{ id: 'voyage-1', status, arrived_at: 'earlier' }] });

            await useControlVoyageAdminOps().revertArrival('voyage-1');

            expect(collections.voyages.toArray).toMatchObject([{ status, arrived_at: 'earlier' }]);
            expect(mocks.notify.mock.calls).toEqual([
                [{ type: 'negative', message: 'programsControl.revertArriveGone' }],
            ]);
        },
    );
});

describe('deleteVoyage', () => {
    it.each([
        ['ready', undefined],
        ['underway', 'programsControl.departureAlreadyLeft'],
        ['cancelled', 'programsControl.departureFinished'],
    ])('looks at the departure again, which another device may have changed: %s', async (status, reason) => {
        const collections = useCollections({ voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status }] });

        const deletion = useControlVoyageAdminOps().deleteVoyage('voyage-1', []);

        await (reason === undefined ? deletion : expect(deletion).rejects.toThrow(reason));
        expect(collections.voyages.size).toBe(reason === undefined ? 0 : 1);
    });

    it('tells the server which boardings staff saw', async () => {
        const collections = useCollections({ voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status: 'ready' }] });
        const remove = vi.spyOn(collections.voyages, 'delete');

        await useControlVoyageAdminOps().deleteVoyage('voyage-1', ['passenger-1']);

        expect(remove.mock.lastCall?.[1]?.metadata).toEqual({ seen_passenger_ids: ['passenger-1'] });
    });
});

describe('a boat or a guide that goes between the check of the form and the save', () => {
    const { createVoyage, updateVoyage } = useControlVoyageAdminOps();
    const fields = { programId: 'program-1', tripId: 'trip-1', waterRouteId: 'route-1' };

    it.each([
        { boatIds: ['boat-1', 'gone'], guideIds: [] },
        { boatIds: ['boat-1'], guideIds: ['gone'] },
    ])('refuses the whole save: $boatIds, $guideIds', async (crew) => {
        const created = useCollections();
        await expect(createVoyage(fields, crew)).rejects.toThrow('common.choicesGone');
        expect(Object.values(created).map(({ size }) => size)).toEqual([0, 0, 0]);

        const updated = useCollections({ voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status: 'ready' }] });
        await expect(updateVoyage('voyage-1', { tripId: 'trip-2' }, crew)).rejects.toThrow('common.choicesGone');
        expect(updated.voyages.get('voyage-1')?.trip_id).toBe('trip-1');
        expect(updated.voyage_boat.size + updated.voyage_guide.size).toBe(0);
    });

    it('still saves the rest of a voyage whose boats staff did not change', async () => {
        const { voyages } = useCollections({
            voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status: 'ready' }],
            voyage_boat: [{ id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'gone' }],
        });
        await updateVoyage('voyage-1', { tripId: 'trip-2' }, {});
        expect(voyages.get('voyage-1')?.trip_id).toBe('trip-2');
    });
});

describe('updateVoyage', () => {
    it.each(['completed', 'cancelled'])('changes nothing on a departure that is %s, even when its form does not say it yet', async (status) => {
        const { voyages } = useCollections({ voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status }] });

        await expect(
            useControlVoyageAdminOps().updateVoyage('voyage-1', { tripId: 'trip-2' }, { boatIds: [], guideIds: [] }),
        ).rejects.toThrow('programsControl.departureFinished');

        expect(voyages.get('voyage-1')?.trip_id).toBe('trip-1');
    });
});

it('leaves nothing to answer about a trip that left while staff typed why they cancel it', async () => {
    useCollections({ voyages: [{ id: 'trip-1', trip_id: 'trip-1', status: 'underway' }] });

    expect(await useControlVoyageAdminOps().cancelTrip({ trip, timezone: 'UTC', reason: 'Orage' })).toBe(true);
});

it('says whether the cancellation of a trip is saved', async () => {
    useCollections({ voyages: [{ id: 'trip-1', trip_id: 'trip-1', status: 'ready' }] });
    const cancel = () => useControlVoyageAdminOps().cancelTrip({ trip, timezone: 'UTC', reason: 'Orage' });

    refuseNext();
    expect(await cancel()).toBe(false);
    expect(await cancel()).toBe(true);
});

describe('when another tab has just created the departure, and this one does not know it yet', () => {
    const boat = { id: 'other-boat', voyage_id: 'trip-1', boat_id: 'boat-1' };

    beforeEach(() => {
        mocks.notify.mockReset();
        heldBoats = [boat];
    });
    afterEach(() => void (heldBoats = []));

    /** The database refuses the same departure twice, then the rows of the other tab arrive, one list after the other. */
    function createElsewhere(): ReturnType<typeof useCollections> {
        const collections = useCollections();
        const { voyages, voyage_boat } = collections;
        saveAction.mockImplementationOnce(async () => {
            void vi
                .waitFor(() => expect(voyages.has('trip-1')).toBe(false))
                .then(() => voyages.insert({ id: 'trip-1', trip_id: 'trip-1', status: 'ready' }))
                .then(async () => {
                    const hasDepartureSince = performance.now();
                    await vi.waitFor(() => expect(performance.now() - hasDepartureSince).toBeGreaterThan(200));
                    voyage_boat.insert(boat);
                });
            throw new Error('UNIQUE constraint failed: ps_data__voyages.id');
        });

        return collections;
    }

    it('starts that departure, with each boat once', async () => {
        const collections = createElsewhere();

        expect(await depart()).toBe(true);

        expect(collections.voyages.toArray).toMatchObject([{ id: 'trip-1', status: 'underway' }]);
        expect(boatsOf(collections)).toEqual([
            ['trip-1', 'boat-1'],
            ['trip-1', 'boat-2'],
        ]);
    });

    it('cancels that departure', async () => {
        const { voyages } = createElsewhere();

        expect(await useControlVoyageAdminOps().cancelTrip({ trip, timezone: 'UTC', reason: 'Orage' })).toBe(true);

        expect(voyages.toArray).toMatchObject([{ id: 'trip-1', status: 'cancelled', cancellation_reason: 'Orage' }]);
    });

    it('says that the trip has one, rather than create another', async () => {
        const { voyages } = createElsewhere();
        const fields = { programId: 'program-1', tripId: 'trip-1', waterRouteId: 'route-1' };

        await expect(useControlVoyageAdminOps().createVoyage(fields, { boatIds: [], guideIds: [] })).rejects.toThrow(
            'programsControlAdmin.tripAlreadyHasVoyage',
        );

        expect(voyages.size).toBe(1);
    });
});
