import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, ref } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, pressEscape, question, settleDialogs } from '../mocks/dialogs';

enableAutoUnmount(afterEach);

const isDeleting = ref(false);
const isDeleted = ref(false);
/** Whether the button goes grey during the deletion, unlike the one of a row. */
const goesGrey = ref(true);
const remove = vi.fn();
/** Ends the deletion. The button stays, as when the device refuses it, unless `isDeleted` says otherwise. */
let finish: () => void;

async function askToDelete(): Promise<void> {
    mount(
        defineComponent({
            setup() {
                const { confirm } = useConfirmDialog();
                const onDelete = () =>
                    confirm({
                        title: 'Delete the boat?',
                        message: 'For good.',
                        okLabel: 'Yes, delete',
                        cancelLabel: 'Keep',
                        isDestructive: true,
                        onOk: async () => {
                            remove();
                            isDeleting.value = true;
                            await new Promise<void>((resolve) => (finish = resolve));
                            isDeleting.value = false;
                        },
                    });
                return { isDeleting, isDeleted, goesGrey, onDelete };
            },
            template: `
                <section>
                    <h2 id="title" tabindex="-1" data-focus-anchor>Boat</h2>
                    <input id="field" />
                    <button v-if="!isDeleted" :disabled="isDeleting && goesGrey" @click="onDelete">Delete</button>
                </section>`,
        }),
        { attachTo: document.body, global: { plugins: [[Quasar, quasarOptions]] } },
    );
    button('Delete').focus();
    button('Delete').click();
    await settleDialogs();
    expect(question()?.contains(document.activeElement)).toBe(true);
}

/** The browser drops the focus of a button that goes grey. The DOM of the tests keeps it there, even after a `blur()`. */
async function confirmDeletion(): Promise<void> {
    button('Yes, delete').click();
    await flushPromises();
    expect(button('Delete').disabled).toBe(true);
    const field = document.getElementById('field')!;
    field.focus();
    field.blur();
}

beforeEach(() => {
    vi.useFakeTimers();
    isDeleting.value = false;
    isDeleted.value = false;
    goesGrey.value = true;
    remove.mockReset();
});

afterEach(() => {
    vi.useRealTimers();
});

it.each([
    ['its other button', () => button('Keep').click()],
    ['Escape', pressEscape],
])('gives the focus back to the button after %s', async (_way, giveUp) => {
    await askToDelete();

    giveUp();
    await settleDialogs();

    expect(question()).toBeNull();
    expect(document.activeElement).toBe(button('Delete'));
});

it.each([
    ['before the question has left', async () => {}],
    ['long after the question has left', settleDialogs],
])('gives the focus back to a button that was grey during the action, which ends %s', async (_when, wait) => {
    await askToDelete();
    await confirmDeletion();
    await wait();
    expect(document.activeElement).toBe(document.body);

    finish();
    await settleDialogs();

    expect(document.activeElement).toBe(button('Delete'));
});

it('leaves the focus where the person put it during the action', async () => {
    await askToDelete();
    await confirmDeletion();
    await settleDialogs();
    document.getElementById('field')!.focus();

    finish();
    await settleDialogs();

    expect(document.activeElement?.id).toBe('field');
});

it('goes to the title of the section when the button is gone after the action', async () => {
    await askToDelete();
    await confirmDeletion();
    await settleDialogs();

    isDeleted.value = true;
    finish();
    await settleDialogs();

    expect(document.activeElement?.id).toBe('title');
});

it('does not ask again while the action of the button is under way, and asks again after', async () => {
    goesGrey.value = false;
    await askToDelete();
    button('Yes, delete').click();
    await settleDialogs();

    button('Delete').click();
    await settleDialogs();
    expect(question()).toBeNull();

    finish();
    await settleDialogs();
    expect(document.activeElement).toBe(button('Delete'));
    button('Delete').click();
    await settleDialogs();
    expect(question()).not.toBeNull();
    expect(remove).toHaveBeenCalledOnce();
});

it('acts once after a double click', async () => {
    await askToDelete();
    const yes = button('Yes, delete');
    yes.click();
    yes.click();
    await settleDialogs();

    expect(remove).toHaveBeenCalledOnce();
});

describe('with a text to type', () => {
    const send = vi.fn<(text: string) => Promise<boolean>>();
    const onClose = vi.fn();
    let answer: (isSaved: boolean) => void;
    let page: VueWrapper;
    const router = createRouter({ history: createMemoryHistory(), routes: ['/', '/login'].map((path) => ({ path, component: { render: () => null } })) });
    const field = () => question()!.querySelector('input')!;

    /** Asks why, types « Orage », and sends it: the device takes its time. */
    async function sendReason(): Promise<void> {
        send.mockReset().mockImplementation(() => new Promise((resolve) => (answer = resolve)));
        onClose.mockReset();
        page = mount(
            defineComponent({
                setup() {
                    const { confirm } = useConfirmDialog();
                    const ask = () =>
                        confirm({
                            title: 'Cancel the trip?',
                            message: 'For good.',
                            okLabel: 'Yes, cancel',
                            cancelLabel: 'Keep',
                            isDestructive: true,
                            textField: { label: 'Why', hint: '', maxLength: 50 },
                            onOk: send,
                            onClose,
                        });
                    return { ask };
                },
                template: '<button @click="ask">Cancel</button>',
            }),
            {
                attachTo: document.body,
                global: { plugins: [[Quasar, quasarOptions], router, createI18n({ legacy: false, locale: 'fr', messages: { fr } })] },
            },
        );
        button('Cancel').focus();
        button('Cancel').click();
        await settleDialogs();
        field().value = ' Orage ';
        field().dispatchEvent(new Event('input'));
        button('Yes, cancel').focus();
        button('Yes, cancel').click();
        await settleDialogs();
    }

    it('stays open, whatever is pressed, until it is saved', async () => {
        await sendReason();
        pressEscape();
        button('Keep').click();
        button('Yes, cancel').click();
        document.querySelector('.q-dialog__backdrop')?.dispatchEvent(new MouseEvent('mousedown'));
        await settleDialogs();
        expect(question()).not.toBeNull();
        expect(onClose).not.toHaveBeenCalled();

        answer(true);
        await settleDialogs();
        expect(question()).toBeNull();
        expect(send).toHaveBeenCalledExactlyOnceWith('Orage');
        expect(onClose).toHaveBeenCalledOnce();
        expect(document.activeElement).toBe(button('Cancel'));
    });

    it('keeps the text to send again when it is refused, or to give up', async () => {
        await sendReason();
        answer(false);
        await settleDialogs();
        expect(field().value).toBe(' Orage ');
        expect(document.activeElement).toBe(button('Yes, cancel'));

        button('Yes, cancel').click();
        await settleDialogs();
        answer(false);
        await settleDialogs();
        expect(send).toHaveBeenCalledTimes(2);

        pressEscape();
        await settleDialogs();
        expect(question()).toBeNull();
        expect(onClose).toHaveBeenCalledOnce();
    });

    it.each([true, false])('goes with the page that asked, even while it is saved: %s', async (isSaved) => {
        await sendReason();
        page.unmount();
        await settleDialogs();
        expect(question()).toBeNull();
        expect(onClose).toHaveBeenCalledOnce();

        // Nothing is left to close.
        answer(isSaved);
        await settleDialogs();
        expect(onClose).toHaveBeenCalledOnce();
    });

    it.each(['saving', 'refused'])('does not keep the person from the sign-in page once its own page is gone: %s', async (state) => {
        await router.push('/');
        await sendReason();
        if (state === 'refused') {
            answer(false);
            await settleDialogs();
        }
        page.unmount();
        void router.push('/login');
        await settleDialogs();

        expect(router.currentRoute.value.path).toBe('/login');
        expect(question()).toBeNull();
    });
});

it('asks nothing once the page is gone', async () => {
    const onCancel = vi.fn();
    let ask!: () => void;
    mount(
        defineComponent({
            setup() {
                const { confirm } = useConfirmDialog();
                ask = () => confirm({ title: '', message: '', okLabel: '', cancelLabel: '', isDestructive: false, onOk: () => {}, onCancel });
                return () => null;
            },
        }),
        { global: { plugins: [[Quasar, quasarOptions]] } },
    ).unmount();
    ask();
    await settleDialogs();

    expect(question()).toBeNull();
    expect(onCancel).toHaveBeenCalledOnce();
});
