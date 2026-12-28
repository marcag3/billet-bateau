import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, nextTick, reactive } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { dropFocusOfDisabled } from '../mocks/browser-focus';
import { hasLostFocus, keepFocus, keepFocusDuring } from '../../utilities/focus-keeper';

enableAutoUnmount(afterEach);

const byId = (id: string) => document.getElementById(id)!;
const focused = () => document.activeElement?.id;

/** Mounts a template whose `state` the test changes. */
function show<State extends object>(template: string, initial: State): State {
    const state = reactive(initial) as State;
    mount(defineComponent({ setup: () => ({ state }), template }), { attachTo: document.body });
    return state;
}

/** Someone presses on an empty part of the page, which takes the focus from what has it. */
function pressBeside(): void {
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    (document.activeElement as HTMLElement).blur();
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
}

function tap(id: string): void {
    byId(id).dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
    byId(id).focus();
}

const pressKey = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

const pressTab = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));

afterEach(() => {
    vi.restoreAllMocks();
});

describe('a control that leaves the page', () => {
    const LIST = `
        <main class="q-page">
            <h1 id="title">Boats</h1>
            <div v-if="state.names" class="q-list" id="list">
                <div v-for="name in state.names" :key="name" class="q-item">
                    <button :id="'open-' + name" data-row-opener>{{ name }}</button>
                    <span v-if="state.blocked === name">Used by a trip</span>
                    <button v-else :id="'delete-' + name">Delete {{ name }}</button>
                </div>
            </div>
            <input id="search" />
        </main>`;
    const list = (names: string[] = ['a', 'b', 'c']) =>
        show<{ names: string[] | null; blocked: string }>(LIST, { names, blocked: '' });

    it('gives the focus to what opens its row, when a reason takes the place of the button', async () => {
        const state = list();
        byId('delete-b').focus();
        state.blocked = 'b';
        await flushPromises();
        expect(focused()).toBe('open-b');
    });

    it('gives it to the next row, else to the one before, else to the empty list', async () => {
        const state = list();
        byId('delete-b').focus();
        state.names = ['a', 'c'];
        await flushPromises();
        expect(focused()).toBe('open-c');

        state.names = ['a'];
        await flushPromises();
        expect(focused()).toBe('open-a');

        state.names = [];
        await flushPromises();
        expect(focused()).toBe('list');
    });

    it('gives it to the title of the page when the list goes too', async () => {
        const state = list();
        byId('delete-b').focus();
        state.names = null;
        await flushPromises();
        expect(focused()).toBe('title');
    });

    it('stays on the same button of a row that is drawn again, at once or a moment later', async () => {
        const state = list();
        byId('delete-b').focus();
        const old = byId('delete-b');
        state.names = null;
        await nextTick();
        state.names = ['a', 'b', 'c'];
        await flushPromises();
        expect(byId('delete-b')).not.toBe(old);
        expect(focused()).toBe('delete-b');
    });

    it('does not bring the focus back to a row once the person has gone on', async () => {
        const state = list();
        byId('delete-b').focus();
        state.names = ['a', 'c'];
        await flushPromises();
        pressTab();
        state.names = ['a', 'b', 'c'];
        await flushPromises();
        expect(focused()).toBe('open-c');
    });

    it('does not bring it back to a row that returns long after, as when the server refuses the deletion', async () => {
        const state = list();
        byId('delete-b').focus();
        state.names = ['a', 'c'];
        await flushPromises();
        vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 2000);
        state.names = ['a', 'b', 'c'];
        await flushPromises();
        expect(focused()).toBe('open-c');
    });

    it('stays on a button that a sync moves', async () => {
        const state = list();
        byId('delete-a').focus();
        state.names = ['b', 'c', 'a'];
        await flushPromises();
        expect(focused()).toBe('delete-a');
    });

    it('leaves the focus alone when another row goes, or when the person put it elsewhere', async () => {
        const state = list();
        byId('delete-b').focus();
        state.names = ['b', 'c'];
        await flushPromises();
        expect(focused()).toBe('delete-b');

        byId('search').focus();
        state.names = ['c'];
        await flushPromises();
        expect(focused()).toBe('search');
    });

    it('leaves it alone when the page moves it itself', async () => {
        const state = list();
        byId('delete-b').focus();
        const onTitle = vi.fn();
        byId('title').addEventListener('focus', onTitle);
        state.names = null;
        await nextTick();
        byId('search').focus();
        await flushPromises();
        expect(focused()).toBe('search');
        expect(onTitle).not.toHaveBeenCalled();
    });

    it('leaves out the safe place of another section', async () => {
        const state = show(
            `<main class="q-page">
                <h1 id="title">Program</h1>
                <section><button id="add" data-focus-anchor>Add</button></section>
                <button v-if="state.isThere" id="leave">Leave</button>
            </main>`,
            { isThere: true },
        );
        byId('leave').focus();
        state.isThere = false;
        await flushPromises();
        expect(focused()).toBe('title');
    });

    it.each([
        ['visibility', 'hidden'],
        ['display', 'none'],
    ])('gives it to the title when a drawer closes on the button (%s), in Safari 16 too', async (property, value) => {
        list();
        const button = byId('delete-b');
        Object.defineProperty(button, 'checkVisibility', { value: undefined });
        button.focus();
        button.closest<HTMLElement>('.q-list')!.style.setProperty(property, value);
        // The layout of a browser, which the DOM of the tests does not have.
        vi.spyOn(button, 'getClientRects').mockReturnValue((value === 'none' ? [] : [{}]) as unknown as DOMRectList);
        button.blur();
        await flushPromises();
        expect(focused()).toBe('title');
    });

    it('takes no focus when nobody had it, or once someone pressed beside it', async () => {
        const state = list();
        state.names = ['b', 'c'];
        await flushPromises();
        expect(document.activeElement).toBe(document.body);

        byId('delete-b').focus();
        pressBeside();
        state.names = ['c'];
        await flushPromises();
        expect(document.activeElement).toBe(document.body);
    });

    it('scrolls to the new place for the keyboard only', async () => {
        const state = list();
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        byId('delete-a').focus();
        state.names = ['b', 'c'];
        await flushPromises();
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });

        pressTab();
        state.names = ['c'];
        await flushPromises();
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });
    });
});

describe('a list with safe places, as on the control panel', () => {
    /** Three trips with the same structure as the cards of the control panel. */
    const panel = () =>
        show(
            `<main class="q-page">
                <h1 id="title">Control panel</h1>
                <p v-if="state.trips.length === 0" id="empty" tabindex="-1" data-focus-anchor />
                <div v-if="state.trips.length > 0">
                    <section v-for="trip in state.trips" :key="trip">
                        <h2 :id="trip" tabindex="-1" data-focus-anchor />
                        <div v-if="trip === 't1'" class="q-list">
                            <div v-for="line in state.lines" :key="line.id" class="q-item">
                                <button v-if="!line.isUnnamed" :id="line.id" data-focus-anchor />
                                <button v-if="line.canBoard" :id="'board-' + line.id">Board {{ line.id }}</button>
                                <button :id="'more-' + line.id" />
                            </div>
                        </div>
                        <button :id="'cancel-' + trip" :disabled="state.isLocked" />
                    </section>
                </div>
            </main>`,
            {
                trips: ['t0', 't1', 't2'],
                lines: [{ id: 'ada', canBoard: true }, { id: 'bob', canBoard: true }] as {
                    id: string;
                    canBoard?: boolean;
                    isUnnamed?: boolean;
                }[],
                isLocked: false,
            },
        );

    it('goes to the name of the guest once their button is gone, even if their line moved', async () => {
        const state = panel();
        byId('board-bob').focus();
        state.lines = [{ id: 'bob' }, { id: 'ada', canBoard: true }];
        await flushPromises();
        expect(focused()).toBe('bob');
    });

    it('goes to the name before when the line has none, or is gone, then to the title of the trip', async () => {
        const state = panel();
        state.lines[1].isUnnamed = true;
        await nextTick();
        byId('board-bob').focus();
        state.lines[1].canBoard = false;
        await flushPromises();
        expect(focused()).toBe('ada');

        state.lines = [];
        await flushPromises();
        expect(focused()).toBe('t1');
    });

    it('goes to the next trip, else to the one before, then to the message of an empty day', async () => {
        const state = panel();
        byId('cancel-t1').focus();
        state.trips = ['t0', 't2'];
        await flushPromises();
        expect(focused()).toBe('t2');

        state.trips = ['t0'];
        await flushPromises();
        expect(focused()).toBe('t0');

        state.trips = [];
        await flushPromises();
        expect(focused()).toBe('empty');
    });

    it('goes to the title of the trip from a button that is grey for good', async () => {
        dropFocusOfDisabled();
        const state = panel();
        byId('cancel-t1').focus();
        state.isLocked = true;
        await flushPromises();
        expect(focused()).toBe('t1');
    });

    it('waits on a button that is grey during its own action', async () => {
        dropFocusOfDisabled();
        const state = panel();
        const button = byId('cancel-t1');
        button.focus();
        let finish!: () => void;
        const action = keepFocusDuring(button, () => new Promise<void>((resolve) => (finish = resolve)));
        state.isLocked = true;
        await flushPromises();
        expect(document.activeElement).toBe(document.body);

        state.isLocked = false;
        finish();
        await action;
        await flushPromises();
        expect(focused()).toBe('cancel-t1');
    });

    it('tells a page that moves the focus itself that it was lost', async () => {
        const state = panel();
        expect(hasLostFocus()).toBe(false);
        byId('cancel-t1').focus();
        expect(hasLostFocus()).toBe(false);
        state.trips = [];
        await nextTick();
        expect(hasLostFocus()).toBe(true);
    });
});

describe('a row that names nothing safe', () => {
    const rows = () =>
        show(
            `<main class="q-page">
                <h1 id="title">Changes to check</h1>
                <div class="q-list" id="list">
                    <div v-for="name in state.names" :key="name" :id="name" class="q-item">
                        {{ name }} <button v-if="name !== state.locked" :id="'dismiss-' + name">Dismiss</button>
                    </div>
                </div>
            </main>`,
            { names: ['a', 'b', 'c'], locked: '' },
        );

    it('gets the focus itself: Enter pressed twice does not dismiss the next one', async () => {
        const state = rows();
        byId('dismiss-b').focus();
        state.names = ['a', 'c'];
        await flushPromises();
        expect(focused()).toBe('c');
    });

    it('gets it too when only its button leaves', async () => {
        const state = rows();
        byId('dismiss-b').focus();
        state.locked = 'b';
        await flushPromises();
        expect(focused()).toBe('b');
    });

    it('does not take a button of the same name in another row for the one that was drawn again', async () => {
        const state = rows();
        byId('dismiss-b').focus();
        state.names = ['a', 'c', 'd'];
        await flushPromises();
        expect(focused()).toBe('c');
    });
});

it('goes to the safe place of the section when a row leaves a list that has none', async () => {
    const state = show(
        `<main class="q-page">
            <h1 id="title">Booking</h1>
            <section>
                <h2 id="tickets" tabindex="-1" data-focus-anchor>Tickets</h2>
                <div class="q-list">
                    <div v-for="name in state.names" :key="name" class="q-item">
                        <button :id="'edit-' + name">Edit {{ name }}</button>
                        <button :id="'remove-' + name">Remove {{ name }}</button>
                    </div>
                </div>
            </section>
        </main>`,
        { names: ['a', 'b'] },
    );
    byId('remove-a').focus();
    state.names = ['b'];
    await flushPromises();
    expect(focused()).toBe('tickets');
});

describe('someone who uses a finger', () => {
    const page = () =>
        show(
            `<div>
                <main class="q-page">
                    <h1 id="title">{{ state.title }}</h1>
                    <form v-if="state.hasForm"><input id="search" :disabled="state.isSending" /><button id="send">Send</button></form>
                </main>
                <div v-if="state.hasNotice" class="q-notification"><button id="close">Close</button></div>
            </div>`,
            { title: 'Bookings', hasForm: true, hasNotice: true, isSending: false },
        );

    it.each([
        ['a finger', () => tap('close'), ''],
        ['a mouse', () => pressBesideNotice(), ''],
        ['the keyboard', () => (pressTab(), byId('close').focus()), 'search'],
    ])('does not open the keyboard of the phone after a notice: closed with %s', async (_with, reachNotice, expected) => {
        const state = page();
        tap('search');
        reachNotice();
        state.hasNotice = false;
        await flushPromises();
        expect(focused()).toBe(expected);
    });

    function pressBesideNotice(): void {
        byId('close').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }));
        byId('close').focus();
    }

    it.each([
        ['a finger', 'touch', ''],
        ['a mouse, then real keys', 'mouse', 'search'],
    ])('gets a field back after a refused form only with keys: reached with %s', async (_with, pointerType, expected) => {
        const state = page();
        byId('search').dispatchEvent(new PointerEvent('pointerdown', { pointerType, bubbles: true }));
        byId('search').focus();
        pressKey('Enter');
        await keepFocusDuring(document.querySelector('form')!, async () => {
            // As the browser does when the field turns grey.
            byId('search').blur();
            state.isSending = true;
            await flushPromises();
            state.isSending = false;
        });
        await flushPromises();
        expect(focused()).toBe(expected);
    });

    it('sees no outline on a title after « Go », unlike someone who uses Tab', async () => {
        const state = page();
        tap('search');
        pressKey('Enter');
        state.hasForm = false;
        await flushPromises();
        expect(focused()).toBe('title');
        expect(byId('title').style.outline).toContain('none');

        state.hasForm = true;
        await nextTick();
        pressTab();
        byId('search').focus();
        expect(byId('title').style.outline).toBe('');
        state.hasForm = false;
        await flushPromises();
        expect(focused()).toBe('title');
        expect(byId('title').style.outline).toBe('');
    });
});

describe('a dialog', () => {
    const page = () =>
        show(
            `<div>
                <main class="q-page">
                    <h1 id="title">Boats</h1>
                    <div class="q-list">
                        <div v-for="name in state.names" :key="name" class="q-item">
                            <button :id="'open-' + name" data-row-opener>{{ name }}</button>
                            <button v-if="state.canDelete" :id="'delete-' + name" :disabled="state.isBusy">Delete</button>
                        </div>
                    </div>
                </main>
                <div v-if="state.dialog" class="q-dialog" :class="state.dialog === 'open' && 'q-dialog--modal'" aria-labelledby="question">
                    <h2 id="question">Delete?</h2>
                    <button v-if="!state.isAnswered" id="yes">Yes</button>
                </div>
            </div>`,
            { names: ['a', 'b'], canDelete: true, isBusy: false, dialog: '' as '' | 'open' | 'closing', isAnswered: false },
        );

    /** Quasar takes the focus from the page before the dialog has it. */
    async function open(state: ReturnType<typeof page>): Promise<void> {
        byId('delete-a').focus();
        byId('delete-a').blur();
        state.dialog = 'open';
        await nextTick();
        byId('yes').focus();
    }

    it('keeps the focus while it is open, and gives it to the row when its button left meanwhile', async () => {
        const state = page();
        await open(state);
        state.canDelete = false;
        await flushPromises();
        expect(focused()).toBe('yes');

        state.dialog = '';
        await flushPromises();
        expect(focused()).toBe('open-a');
    });

    it('gives it to the next row when the row, then the one after, left meanwhile', async () => {
        const state = page();
        state.names = ['a', 'b', 'c'];
        await nextTick();
        await open(state);
        state.names = ['b', 'c'];
        await flushPromises();
        state.names = ['c'];
        await flushPromises();
        state.dialog = '';
        await flushPromises();
        expect(focused()).toBe('open-c');
    });

    it('gives it back to its button once that one is no longer grey', async () => {
        dropFocusOfDisabled();
        const state = page();
        await open(state);
        await keepFocusDuring(byId('delete-a'), async () => {
            state.isBusy = true;
            state.dialog = '';
            await flushPromises();
            state.isBusy = false;
        });
        await flushPromises();
        expect(focused()).toBe('delete-a');
    });

    it('gives it to its own title when the control that had it leaves', async () => {
        const state = page();
        await open(state);
        state.isAnswered = true;
        await flushPromises();
        expect(focused()).toBe('question');
    });
});

describe('a change of page', () => {
    const state = reactive({ title: '', isLoading: false });
    let router: Router;
    let stop: () => void;

    const titled = (id: string, more = '') => defineComponent({ template: `<main class="q-page"><h1 id="${id}">${id}</h1>${more}</main>` });

    beforeEach(async () => {
        Object.assign(state, { title: 'Late', isLoading: false });
        router = createRouter({
            history: createMemoryHistory(),
            routes: [
                { path: '/', component: titled('home', '<a id="link" href="#">Go</a>') },
                { path: '/boats/:id', component: titled('boat', '<button id="next">Next</button>') },
                { path: '/refused', component: titled('refused'), beforeEnter: () => false },
                { path: '/old', redirect: '/boats/1' },
                { path: '/login', component: defineComponent({ mounted: () => byId('email').focus(), template: '<main class="q-page"><h1 id="login">Login</h1><input id="email" /></main>' }) },
                { path: '/late', component: defineComponent({ setup: () => ({ state }), template: '<main class="q-page"><p v-if="state.isLoading">…</p><h1 v-else id="late">{{ state.title }}</h1></main>' }) },
            ],
        });
        stop = keepFocus(router);
        mount({ template: '<nav><a id="menu" href="#">Menu</a></nav><router-view />' }, { attachTo: document.body, global: { plugins: [router] } });
        await router.push('/');
        await flushPromises();
    });
    afterEach(() => stop());

    it('leaves the focus alone when the app opens', () => {
        expect(document.activeElement).toBe(document.body);
    });

    it.each([
        ['a link that leaves with its page', 'link', '/boats/1', 'boat'],
        ['a link of the menu, which stays', 'menu', '/boats/1', 'boat'],
        ['an address that sends elsewhere', 'link', '/old', 'boat'],
    ])('gives it to the title of the page after %s', async (_what, id, path, title) => {
        byId(id).focus();
        await router.push(path);
        await flushPromises();
        expect(focused()).toBe(title);
    });

    it('gives it to the title when nothing had it', async () => {
        await router.push('/boats/1');
        await flushPromises();
        expect(focused()).toBe('boat');
    });

    it('waits for the text of a title that loads', async () => {
        Object.assign(state, { isLoading: true, title: '' });
        byId('menu').focus();
        await router.push('/late');
        await flushPromises();
        state.isLoading = false;
        await flushPromises();
        expect(focused()).toBe('menu');

        state.title = 'Late';
        await flushPromises();
        expect(focused()).toBe('late');
    });

    it('gives up when the person goes elsewhere before the title is there', async () => {
        state.isLoading = true;
        await router.push('/late');
        await flushPromises();
        pressTab();
        byId('menu').focus();
        state.isLoading = false;
        await flushPromises();
        expect(focused()).toBe('menu');
    });

    it('leaves it to the field that the page chose', async () => {
        byId('menu').focus();
        await router.push('/login');
        await flushPromises();
        expect(focused()).toBe('email');
    });

    it.each(['/boats/2', '/boats/1?day=2026-06-15', '/boats/1#details'])('leaves it on a button of the same page, now at %s', async (path) => {
        await router.push('/boats/1');
        await flushPromises();
        byId('next').focus();
        await router.push(path);
        await flushPromises();
        expect(focused()).toBe('next');
    });

    it('leaves it where it was when the page stays', async () => {
        byId('link').focus();
        await router.push('/refused');
        await flushPromises();
        expect(focused()).toBe('link');
    });

    it('waits for a dialog that is still open', async () => {
        const dialog = document.body.appendChild(document.createElement('div'));
        dialog.className = 'q-dialog q-dialog--modal';
        dialog.innerHTML = '<button id="answer">OK</button>';
        byId('answer').focus();
        await router.push('/boats/1');
        await flushPromises();
        expect(focused()).toBe('answer');

        dialog.remove();
        await flushPromises();
        expect(focused()).toBe('boat');
    });

    it('scrolls to the title for the keyboard, but not after Back, which gives the old position back', async () => {
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        await router.push('/boats/1');
        await flushPromises();
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });

        pressTab();
        await router.push('/');
        await flushPromises();
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });

        window.dispatchEvent(new PopStateEvent('popstate'));
        await router.push('/boats/1');
        await flushPromises();
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    });
});
