import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppGuideUpsertModal from '../../components/organisms/AppGuideUpsertModal.vue';
import type { GuideOutput } from '../../powersync/guides.collection';
import { quasarOptions } from '../../quasar.options';
import { i18n, setLocale } from '../../utilities/i18n';
import fr from '../../utilities/locales/fr';
import { button } from '../mocks/dialogs';
import { saveAction } from '../mocks/in-memory-transactor';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

const guide: GuideOutput = { id: 'guide-1', program_id: 'program-1', name: 'Marie', staff_user_id: null, retired_at: null };

let wrapper: VueWrapper;

const field = () => document.querySelector<HTMLInputElement>('.q-dialog input');
const messages = () =>
    [...document.querySelectorAll('.q-notification[role="alert"]')].map((message) => message.textContent).join();

async function submitName(name: string): Promise<void> {
    field()!.value = name;
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    document.querySelector('.q-dialog form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

async function renameTo(name: string, guides: unknown): Promise<void> {
    mocks.context = { activeProgramIdRef: ref('program-1'), collections: { guides: shallowRef(guides) } };
    wrapper = mount(AppGuideUpsertModal, {
        attachTo: document.body,
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });
    (wrapper.vm as unknown as { openEditModal: (row: GuideOutput) => void }).openEditModal(guide);
    await vi.waitFor(() => expect(field()?.value).toBe('Marie'));

    await submitName(name);
}

beforeEach(() => setLocale('fr'));

afterEach(() => wrapper.unmount());

it.each([
    ['the data is not ready', () => null, 'Les données de cet appareil ne sont pas prêtes.'],
    ['the device refuses the write', () => {
        saveAction.mockRejectedValueOnce(new Error('disk full'));
        return localCollection([guide]);
    }, "Une erreur s'est produite. Veuillez réessayer."],
])('keeps the form open and says why when %s', async (_name, guides, reason) => {
    await renameTo('Luc', guides());

    await vi.waitFor(() => expect(messages()).toContain(reason));
    expect(field()?.value).toBe('Luc');
});

async function openCreation(programId: string, guides: unknown): Promise<void> {
    mocks.context = { activeProgramIdRef: ref(programId), collections: { guides: shallowRef(guides) } };
    wrapper = mount(AppGuideUpsertModal, {
        attachTo: document.body,
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });
    (wrapper.vm as unknown as { openCreateModal: () => void }).openCreateModal();
    await vi.waitFor(() => expect(field()).not.toBeNull());
}

it('says in the language of the app that no program is selected', async () => {
    await openCreation('', null);

    await submitName('Luc');

    await vi.waitFor(() => expect(messages()).toContain("Sélectionnez d'abord un programme."));
});

it('goes to the missing name when the button is clicked, and adds nobody', async () => {
    const guides = localCollection([]);
    await openCreation('program-1', guides);
    button(fr.guidesList.create).click();

    await vi.waitFor(() => expect(document.activeElement).toBe(field()));
    expect(field()?.getAttribute('aria-invalid')).toBe('true');
    expect(field()?.closest('.q-field')?.textContent).toContain('Le nom est obligatoire.');
    expect(guides.size).toBe(0);
});
