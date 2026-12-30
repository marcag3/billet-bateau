import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QInput, Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, ref } from 'vue';
import AppForm from '../../components/ui/AppForm.vue';
import AppSubmitButton from '../../components/ui/AppSubmitButton.vue';
import { quasarOptions } from '../../quasar.options';
import { button } from '../mocks/dialogs';

enableAutoUnmount(afterEach);

const required = (value: string) => value !== '' || 'Required';

/** What the server or the page refuses, by field: neither is a rule of Quasar. */
const refused = ref<Record<string, string>>({});
const isDisabled = ref(false);
const submit = vi.fn<() => unknown>();
const sendOtherwise = vi.fn<() => unknown>();
const refuse = vi.fn<() => unknown>();

function openForm(values: { name?: string; email?: string } = {}, attachTo: HTMLElement = document.body): void {
    mount(
        defineComponent({
            components: { AppForm, AppSubmitButton, QInput },
            setup: () => ({
                name: ref(values.name ?? 'Marie'),
                email: ref(values.email ?? 'marie@example.com'),
                required, refused, isDisabled, submit, sendOtherwise, refuse,
            }),
            template: `
                <AppForm has-changes="not-asked" @submit="submit" @refused="refuse">
                    <q-input v-model="name" label="Name" :rules="[required]" :disable="isDisabled" />
                    <q-input v-model="email" label="Email" type="email" :rules="[required]" :disable="isDisabled"
                        :error="refused.email ? true : undefined" :error-message="refused.email" />
                    <AppSubmitButton label="Other" :send-with="sendOtherwise" />
                    <AppSubmitButton label="Send" :disable="isDisabled" />
                </AppForm>`,
        }),
        { attachTo, global: { plugins: [[Quasar, quasarOptions]] } },
    );
}

const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const messages = () => [...document.querySelectorAll('.q-field [role="alert"]')].map((message) => message.textContent);

/** As Quasar needs it: the button acts when the key goes up. */
function pressEnter(on: HTMLElement): void {
    on.focus();
    for (const kind of ['keydown', 'keyup']) {
        on.dispatchEvent(new KeyboardEvent(kind, { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
    }
}

/** A server that answers when the test says so. */
function holdSubmit(answer: () => void = () => {}): () => Promise<void> {
    let finish = (): void => {};
    submit.mockImplementation(async () => {
        isDisabled.value = true;
        await new Promise<void>((resolve) => (finish = resolve));
        answer();
        isDisabled.value = false;
    });

    return async () => {
        finish();
        await flushPromises();
    };
}

beforeEach(() => {
    refused.value = {};
    isDisabled.value = false;
    for (const spy of [submit, sendOtherwise, refuse]) {
        spy.mockReset();
    }
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it.each([
    ['a click', (send: HTMLElement) => send.click()],
    ['the keyboard', pressEnter],
])('shows every error at once and goes to the first one, with %s', async (_name, press) => {
    openForm({ name: '', email: '' });

    press(button('Send'));

    await vi.waitFor(() => expect(messages()).toEqual(['Required', 'Required']));
    await flushPromises();
    expect(document.activeElement).toBe(field('Name'));
    expect(submit).not.toHaveBeenCalled();
});

it('leaves an email that is not one to the page, not to the bubble of the browser', async () => {
    openForm({ email: 'abc' });

    button('Send').click();

    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
});

it('goes to a field that the server refused, once the answer is there', async () => {
    const answer = holdSubmit(() => (refused.value = { email: 'Already used' }));
    openForm();
    pressEnter(button('Send'));
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());

    await answer();

    expect(messages()).toEqual(['Already used']);
    expect(document.activeElement).toBe(field('Email'));
});

it('keeps the button enabled and focused while it sends, and sends once', async () => {
    const answer = holdSubmit();
    openForm();
    pressEnter(button('Send'));
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());
    await flushPromises();

    const send = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(send.querySelector('.q-spinner')).not.toBeNull();
    expect(send.disabled).toBe(false);
    pressEnter(send);
    document.querySelector('form')!.requestSubmit();
    await flushPromises();
    expect(submit).toHaveBeenCalledOnce();

    await answer();
    expect(document.activeElement).toBe(send);
    // The button may go grey for another reason than the sending.
    isDisabled.value = true;
    await flushPromises();
    expect(send.disabled).toBe(true);
});

it('gives the focus back when the sending took it', async () => {
    const answer = holdSubmit();
    openForm();
    field('Email').focus();
    document.querySelector('form')!.requestSubmit();
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());
    // The browser takes the focus from a disabled field.
    field('Email').blur();

    await answer();

    expect(document.activeElement).toBe(field('Email'));
});

it('shows the first error with the other button too, and else does what it says', async () => {
    openForm({ name: '' });

    button('Other').click();
    await vi.waitFor(() => expect(document.activeElement).toBe(field('Name')));
    expect(sendOtherwise).not.toHaveBeenCalled();

    field('Name').value = 'Marie';
    field('Name').dispatchEvent(new Event('input'));
    await flushPromises();
    button('Other').click();
    await vi.waitFor(() => expect(sendOtherwise).toHaveBeenCalledOnce());
    expect(submit).not.toHaveBeenCalled();
});

it('lets the page show its own errors with those of the rules, before it goes to the first one', async () => {
    refuse.mockImplementation(async () => {
        await Promise.resolve();
        refused.value = { email: 'Already used' };
    });
    openForm({ name: '' });

    button('Send').click();

    await vi.waitFor(() => expect(messages()).toEqual(['Required', 'Already used']));
    expect(document.activeElement).toBe(field('Name'));
});

describe('a field out of view', () => {
    /** Where the browser draws the field with its message, in a window of 768 px. */
    let top: number;
    let resize: () => void;
    const scroll = vi.fn<(this: HTMLElement, options?: ScrollIntoViewOptions) => void>();

    beforeEach(() => {
        scroll.mockReset();
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback: () => void) {
                resize = callback;
            }
            observe() {}
            unobserve() {}
            disconnect() {
                resize = () => {};
            }
        });
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 300, 76));
        vi.spyOn(document, 'elementFromPoint').mockImplementation((_x, y) =>
            y >= 0 && y <= window.innerHeight ? field('Name') : null,
        );
        vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement, options) {
            scroll.call(this, options as ScrollIntoViewOptions);
        });
    });

    async function refuseName(attachTo?: HTMLElement): Promise<void> {
        openForm({ name: '' }, attachTo);
        button('Send').click();
        await vi.waitFor(() => expect(document.activeElement).toBe(field('Name')));
        await flushPromises();
    }

    it('comes with its message', async () => {
        top = window.innerHeight - 56;
        await refuseName();

        expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
        expect((scroll.mock.contexts[0] as HTMLElement).textContent).toContain('Required');
    });

    it('does not move the page when both are in view', async () => {
        top = 100;
        await refuseName();
        resize();

        expect(scroll).not.toHaveBeenCalled();
    });

    it('stays in view when what is around it moves, until the person does something', async () => {
        top = 100;
        await refuseName();

        top = window.innerHeight + 200;
        resize();
        expect(scroll).toHaveBeenCalledOnce();

        field('Name').dispatchEvent(new KeyboardEvent('keydown', { key: 'M', bubbles: true }));
        resize();
        expect(scroll).toHaveBeenCalledOnce();
    });

    describe('under the app bar, of 50 px', () => {
        /** Quasar hides the bar on the way down, and shows it again on the way up. */
        let isBarShown: boolean;
        let page: HTMLElement;

        beforeEach(() => {
            page = document.createElement('div');
            page.innerHTML = '<header class="q-header"></header><div></div>';
            document.body.append(page);
            const bar = page.querySelector<HTMLElement>('.q-header')!;
            Object.defineProperty(bar, 'offsetHeight', { value: 50 });
            vi.mocked(document.elementFromPoint).mockImplementation((_x, y) =>
                isBarShown && y < 50 ? bar : field('Name'),
            );
            top = 7;
        });

        afterEach(() => page.remove());

        // Only `start` obeys the margin: for `nearest`, a field in the window has nowhere to go.
        it.each([true, false])('comes below it, whether the bar is shown yet or not: %s', async (isShown) => {
            isBarShown = isShown;
            await refuseName(page.querySelector('div')!);

            expect(scroll).toHaveBeenCalledWith({ block: 'start' });
            expect((scroll.mock.contexts[0] as HTMLElement).style.scrollMarginTop).toBe('50px');
        });

        it('stays where it is in a dialog, which is over the bar', async () => {
            isBarShown = false;
            const dialog = page.querySelector('div')!;
            dialog.className = 'q-dialog';
            await refuseName(dialog);

            expect(scroll).not.toHaveBeenCalled();
        });
    });

    it('goes to the top when the keyboard of a phone covers it', async () => {
        const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: window.innerHeight });
        vi.stubGlobal('visualViewport', viewport);
        top = 500;
        await refuseName();
        expect(scroll).not.toHaveBeenCalled();

        viewport.height = 400;
        viewport.dispatchEvent(new Event('resize'));

        expect(scroll).toHaveBeenCalledWith({ block: 'start' });
    });
});
