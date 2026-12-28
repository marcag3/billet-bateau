import { enableAutoUnmount, mount } from '@vue/test-utils';
import { ClosePopup, QInput, QSelect, Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, ref } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import AppFormDialog from '../../components/molecules/AppFormDialog.vue';
import { whileWriting } from '../../powersync/writes-in-progress';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, pressEscape, question, settleDialogs } from '../mocks/dialogs';

enableAutoUnmount(afterEach);

const isOpen = ref(true);
const hasChanges = ref(false);
const isSaving = ref(false);
const isShown = ref(true);

const page = defineComponent({
    components: { AppFormDialog, QInput, QSelect },
    directives: { ClosePopup },
    setup: () => ({ isOpen, hasChanges, isSaving, isShown, name: ref('Marie'), color: ref(null) }),
    template: `
        <AppFormDialog v-if="isShown" v-model="isOpen" aria-labelledby="title" :has-changes="hasChanges" :is-saving="isSaving">
            <div>
                <h2 id="title">Formulaire</h2>
                <q-input v-model="name" label="Nom" />
                <q-select v-model="color" :options="['Bleu', 'Vert']" label="Couleur" />
                <button v-close-popup>Annuler</button>
            </div>
        </AppFormDialog>`,
});

async function openForm() {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/', component: page },
            { path: '/elsewhere', component: { render: () => null } },
        ],
    });
    await router.push('/');
    mount(RouterView, {
        attachTo: document.body,
        global: {
            plugins: [[Quasar, quasarOptions], router, createI18n({ legacy: false, locale: 'fr', messages: { fr } })],
        },
    });
    await settleDialogs();
    return router;
}

const nameField = () => document.querySelector('input[aria-label="Nom"]') as HTMLInputElement;

describe('AppFormDialog', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        isOpen.value = true;
        hasChanges.value = false;
        isSaving.value = false;
        isShown.value = true;
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    describe.each([
        ['Escape', pressEscape],
        ['the cancel button', () => button('Annuler').click()],
        [
            'a click outside',
            () => document.querySelector('.q-dialog__backdrop')?.dispatchEvent(new MouseEvent('mousedown')),
        ],
    ])('with %s', (_way, close) => {
        it('closes at once when nothing changed', async () => {
            await openForm();

            close();
            await settleDialogs();

            expect(question()).toBeNull();
            expect(isOpen.value).toBe(false);
        });

        it('asks before it loses a change', async () => {
            await openForm();
            hasChanges.value = true;
            await settleDialogs();

            close();
            await settleDialogs();
            expect(question()?.textContent).toContain('Abandonner les modifications ?');
            button('Continuer la modification').click();
            await settleDialogs();
            expect(isOpen.value).toBe(true);

            close();
            await settleDialogs();
            button('Abandonner').click();
            await settleDialogs();
            expect(isOpen.value).toBe(false);
        });

        it('stays open while it saves', async () => {
            await openForm();
            isSaving.value = true;
            await settleDialogs();

            close();
            await settleDialogs();

            expect(question()).toBeNull();
            expect(isOpen.value).toBe(true);
        });
    });

    it('goes back to the field with a second Escape', async () => {
        await openForm();
        hasChanges.value = true;
        await settleDialogs();
        nameField().focus();

        pressEscape();
        await settleDialogs();
        expect(question()).not.toBeNull();
        pressEscape();
        await settleDialogs();

        expect(question()).toBeNull();
        expect(isOpen.value).toBe(true);
        expect(document.activeElement).toBe(nameField());
    });

    it('leaves the first Escape to an open list', async () => {
        await openForm();
        document.querySelector<HTMLElement>('input[aria-label="Couleur"]')?.click();
        await settleDialogs();
        expect(document.querySelector('[role="listbox"]')).not.toBeNull();

        pressEscape();
        await settleDialogs();
        expect(document.querySelector('[role="listbox"]')).toBeNull();
        expect(isOpen.value).toBe(true);

        pressEscape();
        await settleDialogs();
        expect(isOpen.value).toBe(false);
    });

    it('asks before another page loses a change', async () => {
        const router = await openForm();
        hasChanges.value = true;
        await settleDialogs();

        void router.push('/elsewhere');
        await settleDialogs();
        button('Continuer la modification').click();
        await settleDialogs();

        expect(router.currentRoute.value.path).toBe('/');
    });

    it.each([
        { result: 'succeeds', isLost: false },
        { result: 'is refused', isLost: true },
    ])('waits for a save before another page, and asks only if it $result', async ({ isLost }) => {
        const router = await openForm();
        hasChanges.value = true;
        isSaving.value = true;
        await settleDialogs();

        void router.push('/elsewhere');
        await settleDialogs();
        expect(question()).toBeNull();
        expect(router.currentRoute.value.path).toBe('/');

        hasChanges.value = isLost;
        isSaving.value = false;
        await settleDialogs();
        expect(question() !== null).toBe(isLost);
        expect(router.currentRoute.value.path).toBe(isLost ? '/' : '/elsewhere');
    });

    it('waits for the other writes of the tab too: the form follows its saved row only then', async () => {
        const router = await openForm();
        hasChanges.value = true;
        let end!: () => void;
        void whileWriting(() => new Promise<void>((resolve) => (end = resolve)));
        void router.push('/elsewhere');
        await settleDialogs();
        expect(question()).toBeNull();

        hasChanges.value = false;
        end();
        await settleDialogs();
        expect(question()).toBeNull();
        expect(router.currentRoute.value.path).toBe('/elsewhere');
    });

    it('lets go of another page when the form disappears during the save', async () => {
        const router = await openForm();
        hasChanges.value = true;
        isSaving.value = true;
        await settleDialogs();
        void router.push('/elsewhere');
        await settleDialogs();

        isShown.value = false;
        await settleDialogs();

        expect(question()).toBeNull();
        expect(router.currentRoute.value.path).toBe('/elsewhere');
    });
});
