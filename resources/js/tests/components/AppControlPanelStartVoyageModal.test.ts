import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QSelect, Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import AppControlPanelStartVoyageModal from '../../components/control-panel/AppControlPanelStartVoyageModal.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, settleDialogs } from '../mocks/dialogs';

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
        document.body.innerHTML = '';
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

    it('keeps the choices when the trip changes meanwhile', async () => {
        const { wrapper, choose } = await openDialog();
        await choose(fr.programsControl.selectBoats, ['boat-1']);

        await wrapper.setProps({ boardedCount: 2, initialBoatIds: [], initialGuideIds: ['guide-1'] });
        await confirm();

        expect(wrapper.emitted('confirm')).toEqual([[{ boatIds: ['boat-1'], guideIds: [] }]]);
    });
});
