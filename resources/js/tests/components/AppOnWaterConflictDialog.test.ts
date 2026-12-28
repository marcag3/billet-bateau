import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, ref, shallowRef, useTemplateRef } from 'vue';
import { createI18n } from 'vue-i18n';
import AppOnWaterConflictDialog from '../../components/control-panel/AppOnWaterConflictDialog.vue';
import { useOnWaterVoyages } from '../../composables/useOnWaterVoyages';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, pressEscape, question, settleDialogs } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

type Row = Record<string, unknown>;

const text = fr.programsControl;

/** Rabaska 1 left at 11:00 with Marie, and Rabaska 2 at noon. The trip of 13:00 is boarding. */
function open() {
    const collections = {
        voyages: localCollection<Row>([
            { id: 'v-11', trip_id: 't-11', status: 'underway', started_at: new Date('2026-06-15T11:00:00Z') },
            { id: 'v-12', trip_id: 't-12', status: 'underway', started_at: new Date('2026-06-15T12:00:00Z') },
            { id: 'v-13', trip_id: 't-13', status: 'ready', started_at: null },
        ]),
        voyage_boat: localCollection<Row>([
            { id: 'vb-1', voyage_id: 'v-11', boat_id: 'boat-1' },
            { id: 'vb-2', voyage_id: 'v-12', boat_id: 'boat-2' },
        ]),
        voyage_guide: localCollection<Row>([{ id: 'vg-1', voyage_id: 'v-11', guide_id: 'guide-1' }]),
        trips: localCollection<Row>(
            [11, 12, 13].map((hour) => ({
                id: `t-${hour}`,
                product_id: 'product-1',
                scheduled_departure_at: new Date(`2026-06-15T${hour}:00:00Z`),
            })),
        ),
        products: localCollection<Row>([{ id: 'product-1', name: 'Boucle' }]),
        boats: localCollection<Row>([1, 2, 3].map((n) => ({ id: `boat-${n}`, name: `Rabaska ${n}` }))),
        guides: localCollection<Row>([{ id: 'guide-1', name: 'Marie' }]),
    };
    mocks.context = {
        collections: Object.fromEntries(Object.entries(collections).map(([name, col]) => [name, shallowRef(col)])),
    };

    type Dialog = InstanceType<typeof AppOnWaterConflictDialog>;
    let dialog!: Readonly<{ value: Dialog | null }>;
    mount(
        {
            setup() {
                const { voyagesOnWater } = useOnWaterVoyages(ref('UTC'));
                dialog = useTemplateRef<Dialog>('dialog');
                return () => h(AppOnWaterConflictDialog, { ref: 'dialog', voyagesOnWater: voyagesOnWater.value ?? [] });
            },
        },
        {
            attachTo: document.body,
            global: {
                plugins: [[Quasar, quasarOptions], createI18n({ legacy: false, locale: 'fr', messages: { fr } })],
            },
        },
    );

    /** Asks for the trip of 13:00, and records the answer. */
    const depart = async (input: Partial<Parameters<Dialog['confirmDeparture']>[0]> = {}) => {
        const answer = vi.fn();
        void dialog.value
            ?.confirmDeparture({ tripId: 't-13', voyageId: 'v-13', boatIds: ['boat-1'], guideIds: [], ...input })
            .then(answer);
        await settleDialogs();
        return answer;
    };

    return { collections, depart };
}

const content = () => question()?.textContent?.replace(/\s+/g, ' ') ?? '';

async function click(name: string): Promise<void> {
    button(name).focus();
    button(name).click();
    await settleDialogs();
}

const arrivalOf = (boat: string, hour: number) =>
    `${text.arriveConfirmButton}, ${boat} · sur l'eau depuis ${hour} h`;

/** Clicks the button of a voyage, then answers its confirmation. */
async function markArrival(name: string, answer = text.arriveConfirmButton): Promise<void> {
    await click(name);
    [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
        .filter((element) => element.textContent?.trim() === answer)
        .at(-1)
        ?.click();
    await settleDialogs();
}

describe('AppOnWaterConflictDialog', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-06-15T13:00:00Z') });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([
        ['nothing chosen is on the water', { boatIds: ['boat-3'] }],
        ['the voyage is the one that departs', { voyageId: 'v-11', tripId: 't-11' }],
        ['another device created the voyage of the trip', { voyageId: null, tripId: 't-11' }],
    ])('asks nothing when %s', async (_case, input) => {
        const answer = await open().depart(input);

        expect(question()).toBeNull();
        expect(answer).toHaveBeenCalledExactlyOnceWith(true);
    });

    it('names each boat and guide with its trip, and departs anyway', async () => {
        const answer = await open().depart({ boatIds: ['boat-1', 'boat-2'], guideIds: ['guide-1'] });

        expect(content()).toContain("Rabaska 1, Marie · sur l'eau depuis 11 hAvec la sortie de 11 h, Boucle");
        expect(content()).toContain("Rabaska 2 · sur l'eau depuis 12 hAvec la sortie de 12 h, Boucle");
        expect(document.activeElement).toBe(button(text.onWaterBack));
        expect(answer).not.toHaveBeenCalled();

        await click(text.departAnyway);

        expect(answer).toHaveBeenCalledExactlyOnceWith(true);
        expect(question()).toBeNull();
    });

    it.each([
        ['the button', () => button(text.onWaterBack).click()],
        ['Escape', pressEscape],
    ])('goes back with %s', async (_case, leave) => {
        const answer = await open().depart();

        leave();
        await settleDialogs();

        expect(answer).toHaveBeenCalledExactlyOnceWith(false);
        expect(question()).toBeNull();
    });

    it('ignores the second tap of a double tap while it opens', async () => {
        const { depart } = open();
        const asked = depart();
        await flushPromises();
        button(text.departAnyway).click();
        document.querySelector('.q-dialog__backdrop')?.dispatchEvent(new MouseEvent('mousedown'));

        expect(await asked).not.toHaveBeenCalled();
        expect(question()).not.toBeNull();
    });

    it('marks an arrival without departing, and keeps announcing the other voyage', async () => {
        const { collections, depart } = open();
        const answer = await depart({ boatIds: ['boat-1', 'boat-2'] });

        await markArrival(arrivalOf('Rabaska 1', 11));

        expect(collections.voyages.get('v-11')).toMatchObject({ status: 'completed' });
        expect(collections.voyages.get('v-12')).toMatchObject({ status: 'underway' });
        expect(content()).toContain('Rabaska 1Avec la sortie de 11 h, Boucle' + text.onWaterCleared);
        expect(document.activeElement?.textContent?.trim()).toBe(text.onWaterCleared);
        expect(button(text.departAnyway)).toBeDefined();
        expect(answer).not.toHaveBeenCalled();

        await markArrival(arrivalOf('Rabaska 2', 12));

        expect(button(text.departAnyway)).toBeUndefined();
        expect(answer).not.toHaveBeenCalled();
        await click(text.confirmDepart);
        expect(answer).toHaveBeenCalledExactlyOnceWith(true);
    });

    it('leaves the other voyage on the water when staff say « not yet »', async () => {
        const { collections, depart } = open();
        const answer = await depart();

        await markArrival(arrivalOf('Rabaska 1', 11), text.notArrived);

        expect(collections.voyages.get('v-11')).toMatchObject({ status: 'underway' });
        expect(button(text.departAnyway)).toBeDefined();
        expect(answer).not.toHaveBeenCalled();
    });

    it('stays as it was when the arrival is not saved', async () => {
        const { collections, depart } = open();
        const answer = await depart();
        const refused = Promise.reject(new Error('disk full'));
        refused.catch(() => {});
        vi.spyOn(collections.voyages, 'update').mockReturnValueOnce({ isPersisted: { promise: refused } } as never);

        await markArrival(arrivalOf('Rabaska 1', 11));

        expect(button(arrivalOf('Rabaska 1', 11))).toBeDefined();
        expect(button(text.departAnyway)).toBeDefined();
        expect(answer).not.toHaveBeenCalled();
    });

    it('follows what another device changes while it is open', async () => {
        const { collections, depart } = open();
        await depart({ boatIds: ['boat-1', 'boat-3'] });

        collections.voyages.update('v-11', (draft) => {
            draft.status = 'completed';
        });
        await settleDialogs();
        expect(content()).toContain(text.onWaterCleared);
        expect(button(text.confirmDepart)).toBeDefined();

        collections.voyage_boat.insert({ id: 'vb-3', voyage_id: 'v-12', boat_id: 'boat-3' });
        await settleDialogs();
        expect(content()).toContain("Rabaska 3 · sur l'eau depuis 12 h");
        expect(button(text.departAnyway)).toBeDefined();
    });
});
