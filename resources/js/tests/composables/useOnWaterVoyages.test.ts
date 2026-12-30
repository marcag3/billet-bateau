import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import { useOnWaterVoyages } from '../../composables/useOnWaterVoyages';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

type Row = Record<string, unknown>;

function open(voyage: Row = {}, { locale = 'fr', trips = [{ id: 'trip-1', product_id: 'product-1', scheduled_departure_at: new Date('2026-06-15T15:00:00Z') }] as Row[], collections: others = {} as Record<string, unknown>, failedLists = shallowRef(new Set<string>()) } = {}) {
    const collections = {
        voyages: localCollection<Row>([
            { id: 'voyage-1', trip_id: 'trip-1', status: 'underway', started_at: new Date('2026-06-15T15:04:00Z'), ...voyage },
            { id: 'voyage-2', trip_id: null, status: 'completed', started_at: new Date('2026-06-15T12:00:00Z') },
        ]),
        voyage_boat: localCollection<Row>([
            { id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'boat-1' },
            { id: 'vb-2', voyage_id: 'voyage-2', boat_id: 'boat-2' },
        ]),
        voyage_guide: localCollection<Row>([{ id: 'vg-1', voyage_id: 'voyage-1', guide_id: 'guide-1' }]),
        trips: localCollection<Row>(trips),
        products: localCollection<Row>([{ id: 'product-1', name: 'Rabaska · Boucle' }]),
        boats: localCollection<Row>([{ id: 'boat-1', name: 'Rabaska 1' }, { id: 'boat-2', name: 'Rabaska 2' }]),
        guides: localCollection<Row>([{ id: 'guide-1', name: 'Marie' }]),
    };
    mocks.context = {
        failedLists,
        collections: Object.fromEntries(Object.entries({ ...collections, ...others }).map(([name, col]) => [name, shallowRef(col)])),
    };
    let result!: ReturnType<typeof useOnWaterVoyages>;
    mount(
        { setup: () => ((result = useOnWaterVoyages(ref('America/Toronto'))), () => null) },
        { global: { plugins: [createI18n({ legacy: false, locale, messages: { fr, en } })] } },
    );
    return { ...result, collections };
}

describe('useOnWaterVoyages, on a device in Tokyo', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-06-15T17:55:00Z'), toFake: ['Date', 'setInterval', 'clearInterval'] });
    });

    afterEach(() => vi.useRealTimers());

    it('says which boats and guides are on the water, since when and with which trip', () => {
        const { voyagesOnWater, onWaterMark } = open();

        expect(voyagesOnWater.value).toEqual([
            {
                id: 'voyage-1',
                tripId: 'trip-1',
                boats: [{ id: 'boat-1', name: 'Rabaska 1' }],
                guides: [{ id: 'guide-1', name: 'Marie' }],
                sinceLabel: "sur l'eau depuis 11 h 04",
                tripLabel: 'Avec la sortie de 11 h, Rabaska · Boucle',
            },
        ]);
        expect(onWaterMark('boat-1')).toBe(" · sur l'eau depuis 11 h 04");
        expect(onWaterMark('guide-1')).toBe(" · sur l'eau depuis 11 h 04");
        expect(onWaterMark('boat-2')).toBe('');
        expect(onWaterMark('boat-1', 'voyage-1')).toBe('');
    });

    it('follows an arrival marked meanwhile', async () => {
        const { voyagesOnWater, collections } = open();

        collections.voyages.update('voyage-1', (draft) => {
            draft.status = 'completed';
        });
        await nextTick();

        expect(voyagesOnWater.value).toEqual([]);
    });

    it('does not say that nothing is on the water while the boats of a voyage load', async () => {
        const { collection, finish } = loadingCollection([{ id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'boat-1' }]);
        const { voyagesOnWater, onWaterMark } = open({}, { collections: { voyage_boat: collection } });
        expect(voyagesOnWater.value).toBeNull();

        finish();
        await nextTick();

        expect(voyagesOnWater.value).toMatchObject([{ boats: [{ id: 'boat-1' }] }]);
        expect(onWaterMark('boat-1')).not.toBe('');
    });

    it.each([
        { failed: 'voyages', onWater: [] },
        { failed: 'products', onWater: [] },
        { failed: 'boats', onWater: [{ boats: [], guides: [{ id: 'guide-1' }] }] },
        { failed: 'voyage_guide', onWater: [{ boats: [{ id: 'boat-1' }], guides: [] }] },
    ])('waits no more once the $failed could not load, and keeps what it knows', async ({ failed, onWater }) => {
        const { collection, fail } = loadingCollection([]);
        const failedLists = shallowRef(new Set<string>());
        const { voyagesOnWater } = open({}, { collections: { [failed]: collection }, failedLists });
        expect(voyagesOnWater.value).toBeNull();

        fail();
        failedLists.value = new Set([failed]);
        await nextTick();

        expect(voyagesOnWater.value).toMatchObject(onWater);
        expect(voyagesOnWater.value).toHaveLength(onWater.length);
    });

    it.each([
        ['fr', '2026-06-15T03:30:00Z', "sur l'eau depuis le 14 juin, 23 h 30"],
        ['en', '2026-06-15T03:30:00Z', 'on the water since June 14, 11:30 PM'],
        ['fr', '2025-08-02T15:00:00Z', "sur l'eau depuis le 2 août 2025, 11 h"],
        ['fr', null, "sur l'eau"],
    ])('says the day when it is not today (%s, %s)', (locale, startedAt, label) => {
        const { voyagesOnWater } = open({ started_at: startedAt && new Date(startedAt) }, { locale });

        expect(voyagesOnWater.value![0].sinceLabel.replace(/\s/g, ' ')).toBe(label);
    });

    it.each([
        ['its trip was deleted', { trip_id: null }, 'Sa sortie a été supprimée.'],
        ['its trip is of another day', { trip_id: 'trip-0' }, 'Avec la sortie du 14 juin, 11 h, —'],
    ])('still flags a voyage when %s', (_case, voyage, tripLabel) => {
        const { voyagesOnWater, onWaterMark } = open(voyage, {
            trips: [{ id: 'trip-0', product_id: null, scheduled_departure_at: new Date('2026-06-14T15:00:00Z') }],
        });

        expect(onWaterMark('boat-1')).not.toBe('');
        expect(voyagesOnWater.value![0].tripLabel).toBe(tripLabel);
    });
});
