import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QSelect, Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import AppControlPanelStartVoyageModal from '../../components/control-panel/AppControlPanelStartVoyageModal.vue';
import { failedLists } from '../../powersync/failed-lists';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, pressEscape, question, settleDialogs } from '../mocks/dialogs';

enableAutoUnmount(afterEach);

const message = fr.programsControl.boatsRequired;

async function openDialog(props = {}) {
    const wrapper = mount(AppControlPanelStartVoyageModal, {
        attachTo: document.body,
        props: {
            open: false,
            boatOptions: [{ label: 'Alouette', value: 'boat-1' }],
            guideOptions: [{ label: 'Marie', value: 'guide-1' }],
            initialBoatIds: [],
            initialGuideIds: [],
            departureTimes: [],
            boardedCount: 1,
            bookedCount: 2,
            isLoading: false,
            ...props,
        },
        global: {
            plugins: [
                [Quasar, quasarOptions],
                createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
            ],
        },
    });
    await wrapper.setProps({ open: true });
    await settleDialogs();

    const choose = async (label: string, values: string[]) => {
        wrapper
            .findAllComponents(QSelect)
            .find((select) => select.props('label') === label)
            ?.vm.$emit('update:modelValue', values);
        await flushPromises();
    };

    return { wrapper, choose };
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
const chips = () => [...dialog().querySelectorAll('.q-chip')].map((chip) => chip.querySelector('.ellipsis')?.textContent);
const boats = () =>
    dialog().querySelector(`[role="combobox"][aria-label="${fr.programsControl.selectBoats}"]`) as HTMLElement;

async function confirm(): Promise<void> {
    button(fr.programsControl.confirmDepart).click();
    await settleDialogs();
}

describe('AppControlPanelStartVoyageModal', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for a boat at the field, which takes the focus, and keeps the chosen guides', async () => {
        const { wrapper, choose } = await openDialog();
        await choose(fr.programsControl.selectGuides, ['guide-1']);
        expect(dialog().textContent).not.toContain(message);

        await confirm();

        expect(wrapper.emitted('confirm')).toBeUndefined();
        expect(document.activeElement).toBe(boats());
        expect(boats().getAttribute('aria-expanded')).toBe('false');
        const described = document.getElementById(boats().getAttribute('aria-describedby') ?? '');
        expect(described?.textContent).toContain(message);
        expect(described?.querySelector('[role="alert"]')).not.toBeNull();

        await choose(fr.programsControl.selectBoats, ['boat-1']);
        expect(boats().getAttribute('aria-invalid')).toBeNull();

        await confirm();
        expect(wrapper.emitted('confirm')).toEqual([[{ boatIds: ['boat-1'], guideIds: ['guide-1'] }]]);
    });

    it('closes without a question once its boats are back, in another order', async () => {
        const { wrapper, choose } = await openDialog({ initialBoatIds: ['boat-1', 'boat-2'] });
        await choose(fr.programsControl.selectBoats, ['boat-2']);
        await choose(fr.programsControl.selectBoats, ['boat-2', 'boat-1']);

        pressEscape();
        await settleDialogs();

        expect(question()).toBeNull();
        expect(wrapper.emitted('update:open')).toEqual([[false]]);
    });

    it('opens again without the error', async () => {
        const { wrapper } = await openDialog();
        await confirm();
        expect(boats().getAttribute('aria-invalid')).toBe('true');

        await wrapper.setProps({ open: false });
        await settleDialogs();
        await wrapper.setProps({ open: true });
        await settleDialogs();

        expect(boats().getAttribute('aria-invalid')).toBeNull();
    });

    it('follows the plan that another device changes, and sends only what staff changed here', async () => {
        const { wrapper, choose } = await openDialog({ initialBoatIds: ['boat-1'], guideOptions: [{ label: 'Marie', value: 'guide-1' }, { label: 'Paul', value: 'guide-2' }] });
        await choose(fr.programsControl.selectGuides, ['guide-2']);

        await wrapper.setProps({ boardedCount: 2, initialBoatIds: ['boat-1', 'boat-2'], initialGuideIds: ['guide-1'] });
        expect(chips()).toEqual(['Alouette', fr.programsControl.boatNotFound, 'Paul']);
        await wrapper.setProps({ boatOptions: [{ label: 'Alouette', value: 'boat-1' }, { label: 'Huard', value: 'boat-2' }] });
        await confirm();

        expect(wrapper.emitted('confirm')).toEqual([[{ boatIds: null, guideIds: ['guide-2'] }]]);
    });

    it('shows the plan again when it opens again, and not what was chosen before', async () => {
        const { wrapper, choose } = await openDialog({ initialBoatIds: ['boat-1'] });
        await choose(fr.programsControl.selectGuides, ['guide-1']);
        await wrapper.setProps({ open: false });
        await settleDialogs();
        await wrapper.setProps({ open: true });
        await settleDialogs();

        expect(chips()).toEqual(['Alouette']);
    });

    it('locks the boats that could not load, then shows them once they answer', async () => {
        const { wrapper } = await openDialog({ initialBoatIds: null });
        expect(boats().getAttribute('aria-disabled') ?? boats().hasAttribute('disabled')).toBeTruthy();

        await wrapper.setProps({ initialBoatIds: ['boat-1'] });
        expect(chips()).toEqual(['Alouette']);
        await confirm();

        expect(wrapper.emitted('confirm')).toEqual([[{ boatIds: null, guideIds: null }]]);
    });

    it('shows no id while the boats and the guides load, and keeps the chosen ones', async () => {
        const { wrapper } = await openDialog({
            boatOptions: null,
            guideOptions: null,
            initialBoatIds: ['boat-1'],
            initialGuideIds: ['guide-1'],
        });
        expect(chips()).toEqual(['…', '…']);
        expect(dialog().outerHTML).not.toMatch(/(boat|guide)-1/);

        await wrapper.setProps({
            boatOptions: [{ label: 'Alouette', value: 'boat-1' }],
            guideOptions: [{ label: 'Marie', value: 'guide-1' }],
        });
        expect(chips()).toEqual(['Alouette', 'Marie']);

        await confirm();
        expect(wrapper.emitted('confirm')).toEqual([[{ boatIds: null, guideIds: null }]]);
    });

    it('says that a chosen boat or guide is gone, without its id, until staff remove it', async () => {
        const { wrapper } = await openDialog({ initialBoatIds: ['boat-1', 'boat-9'], initialGuideIds: ['guide-9'] });
        const { boatNotFound, guideNotFound } = fr.programsControl;
        expect(chips()).toEqual(['Alouette', boatNotFound, guideNotFound]);
        expect(dialog().outerHTML).not.toMatch(/(boat|guide)-9/);

        for (const missing of [2, 1]) {
            await confirm();
            expect(wrapper.emitted('confirm')).toBeUndefined();
            dialog().querySelectorAll<HTMLElement>('.q-chip__icon--remove')[missing]?.click();
            await flushPromises();
        }
        await confirm();
        expect(wrapper.emitted('confirm')).toEqual([[{ boatIds: ['boat-1'], guideIds: [] }]]);
    });

    it.each([{ failed: [] }, { failed: ['boats', 'guides'] as const }])(
        'departs while the boats and the guides are not loaded: $failed',
        async ({ failed }) => {
            failedLists.value = new Set(failed);
            const { wrapper } = await openDialog({
                boatOptions: null,
                guideOptions: null,
                initialBoatIds: ['boat-1'],
                initialGuideIds: ['guide-1'],
            });
            await confirm();
            failedLists.value = new Set();

            expect(wrapper.emitted('confirm')).toEqual([[{ boatIds: null, guideIds: null }]]);
        },
    );

    it.each([
        { options: null, failed: ['boats'] as const, notice: fr.programsControl.departWithoutBoatList },
        { options: [{ label: 'Alouette', value: 'boat-1', isRetired: true }], failed: [], notice: fr.programsControl.departWithoutBoat },
    ])('says before the click that it departs without a boat, when none can be chosen: $notice', async ({ options, failed, notice }) => {
        failedLists.value = new Set(failed);
        const { wrapper } = await openDialog({ boatOptions: options });
        expect(dialog().textContent).toContain(notice);

        await confirm();
        failedLists.value = new Set();

        expect(wrapper.emitted('confirm')).toEqual([[{ boatIds: null, guideIds: null }]]);
    });

    it('waits for the boats that still load before it departs without one', async () => {
        const { wrapper } = await openDialog({ boatOptions: null });

        await confirm();

        expect(wrapper.emitted('confirm')).toBeUndefined();
    });
});
