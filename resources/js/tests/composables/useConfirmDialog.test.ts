import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defineComponent, ref } from 'vue';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { quasarOptions } from '../../quasar.options';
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
