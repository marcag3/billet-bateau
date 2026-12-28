/* eslint no-restricted-properties: 'off' -- The one place that decides from what has the focus. */
import { nextTick } from 'vue';
import type { Router } from 'vue-router';

/**
 * The one place that moves a lost focus. A browser drops the focus when its element leaves the page, moves in it, turns
 * grey or is hidden: someone on a keyboard starts again from the top, and a screen reader says nothing. The focus then goes to the
 * first of these that is there:
 *
 * 1. the same button, when it was moved or drawn again;
 * 2. what opens its row (`data-row-id`, `data-focus-anchor`, else its first link or button);
 * 3. the next row of the list, else the one before;
 * 4. the `data-focus-anchor` of its `<section>`, then of the sections beside it;
 * 5. the list, which says that it is empty;
 * 6. the `data-focus-anchor` of the page outside of any section, else the title of the page or of the dialog.
 *
 * A list with a `data-focus-anchor` only gives the focus to those, the one before first. An anchor must do nothing risky:
 * Enter may be pressed twice.
 *
 * A change of page gives the focus to the title of the new page, once it has a text. Whoever chooses a better place, a
 * page or a person, keeps it: a page only has to call `focus()` before or right after `nextTick()`.
 */

const ANCHOR = '[data-focus-anchor]';
const ROW_OPENER = `[data-row-id], ${ANCHOR}`;
const CONTROL = 'a[href], button:not(:disabled)';
const ROW = 'tr, article, li, .q-item';
const LIST = 'ul, .q-list, .q-table__container';
const PAGE = '.q-page';
const OVERLAY = '.q-dialog, .q-menu, .q-notification';
/** Quasar removes this class as soon as the dialog starts to close. */
const OPEN_DIALOG = '.q-dialog--modal';

/** A row that comes back later than this was refused by the server, or is new: the person has gone on. */
const REDRAWN_WITHIN_MS = 1000;

/** Where an element was before it left: between two nodes that may still be there. */
type Spot = { parent: Node; before: Node | null; after: Node | null };

/** What had the focus last, on the page or in one of the dialogs and menus above it. */
type Place = {
    element: HTMLElement;
    overlay: Element | null;
    spot: Spot | null;
    isLost: boolean;
    /** Someone pressed on an empty part of the page. */
    isLeft: boolean;
};

/** One for the page and one for each dialog or menu, the last one that had the focus at the end. */
let places: Place[] = [];
/** A page that just opened, and whose title waits for the focus. */
let arrival: { focused: Element | null; hasActed: boolean; preventScroll: boolean } | null = null;
/** Where a lost focus went, in case its button is drawn again. */
let landing: { element: Element; from: Place; until: number } | null = null;
let addedNodes: Node[] = [];
const elementsWithAction = new Set<Element>();

let isScheduled = false;
let isMovingFocus = false;
let isPressing = false;
let isByKeyboard = false;
let isBackOrForward = false;
let stopKeeping = (): void => {};

/** To call once for the app. Returns how to stop. */
export function keepFocus(router?: Router): () => void {
    stopKeeping();
    const listeners = new AbortController();
    const options = { capture: true, passive: true, signal: listeners.signal };
    document.addEventListener('focusin', onFocusIn, options);
    document.addEventListener('focusout', onFocusOut, options);
    document.addEventListener('keydown', onKeydown, options);
    document.addEventListener('pointerdown', onPress, options);
    document.addEventListener('mousedown', onPress, options);
    document.addEventListener('mouseup', () => (isPressing = false), options);
    window.addEventListener('popstate', () => (isBackOrForward = true), options);

    const observer = new MutationObserver(onMutations);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });

    const stopFollowing = router?.afterEach((to, from, failure) => {
        const preventScroll = isBackOrForward || !isByKeyboard;
        isBackOrForward = false;
        // The app opens, or the same page shows something else: another day, another boat.
        if (failure !== undefined || from.matched.length === 0 || to.matched.at(-1) === from.matched.at(-1)) {
            return;
        }
        arrival = { focused: document.activeElement, hasActed: false, preventScroll };
        schedule();
    });

    return (stopKeeping = () => {
        listeners.abort();
        observer.disconnect();
        stopFollowing?.();
        places = [];
        arrival = landing = null;
        addedNodes = [];
        elementsWithAction.clear();
        isByKeyboard = isPressing = isBackOrForward = false;
        stopKeeping = () => {};
    });
}

/**
 * Runs an action during which this button, or the fields of this form, are grey: the focus waits for them. Without it, a
 * grey button counts as locked for good.
 */
export async function keepFocusDuring<T>(element: Element, action: () => T | Promise<T>): Promise<T> {
    const control = controlOf(element);
    elementsWithAction.add(control);
    try {
        return await action();
    } finally {
        elementsWithAction.delete(control);
        schedule();
    }
}

/** Whether the action that this button started is not over. */
export function isActionUnderWay(element: Element): boolean {
    return elementsWithAction.has(controlOf(element));
}

/** For a page that knows a better place, right after an update: whether what had the focus has just left. */
export function hasLostFocus(): boolean {
    const place = places.at(-1);

    return arrival === null && place !== undefined && !place.isLeft && !place.element.isConnected && focusedElement() === null;
}

function onFocusIn({ target }: FocusEvent): void {
    if (!(target instanceof HTMLElement)) {
        return;
    }
    if (!isMovingFocus) {
        landing = null;
    }
    const element = controlOf(target);
    const overlay = element.closest(OVERLAY);
    places = places.filter((place) => place.overlay !== overlay && place.overlay?.isConnected !== false);
    places.push({ element, overlay, spot: null, isLost: false, isLeft: false });
}

/** A tap gives the focus to a part of a Quasar button. */
function controlOf<E extends Element>(element: E): E | HTMLElement {
    return element.closest<HTMLElement>('button, a[href]') ?? element;
}

function onFocusOut({ relatedTarget }: FocusEvent): void {
    const place = places.at(-1);
    if (relatedTarget !== null || place === undefined) {
        return;
    }
    if (isPressing) {
        place.isLeft = true;
    } else if (isHidden(place.element)) {
        // As by a drawer that closes, which changes nothing in the page.
        place.isLost = true;
        schedule();
    }
}

function onKeydown({ key }: KeyboardEvent): void {
    isPressing = false;
    // The other keys also come from the keyboard of a phone.
    isByKeyboard ||= key === 'Tab';
    onAction();
}

function onPress({ type }: Event): void {
    isPressing = type === 'mousedown';
    isByKeyboard = false;
    const place = places.at(-1);
    if (place !== undefined && focusedElement() === null) {
        place.isLeft = true;
    }
    onAction();
}

function onAction(): void {
    landing = null;
    isBackOrForward = false;
    if (arrival !== null) {
        arrival.hasActed = true;
    }
}

function onMutations(records: MutationRecord[]): void {
    places.forEach((place) => follow(place, records));
    const isOverlayGone = places.at(-1)?.overlay?.isConnected === false;
    if (arrival !== null || landing !== null || isOverlayGone || places.at(-1)?.isLost) {
        addedNodes.push(...records.flatMap((record) => [...record.addedNodes]));
        schedule();
    }
}

/** Notes whether the browser dropped the focus of this element, and where it was. */
function follow(place: Place, records: MutationRecord[]): void {
    const { element } = place;
    if (element.isConnected) {
        place.spot = null;
        place.isLost ||= element.matches(':disabled') || (focusedElement() === null && records.some(({ removedNodes }) => holds(removedNodes, element)));
        return;
    }
    place.isLost = true;
    for (const { target, removedNodes, previousSibling, nextSibling } of records) {
        const { spot } = place;
        if (holds(removedNodes, element) || (spot !== null && !spot.parent.isConnected && holds(removedNodes, spot.parent))) {
            place.spot = { parent: target, before: previousSibling, after: nextSibling };
        } else if (spot !== null) {
            const removed = [...removedNodes];
            place.spot = {
                parent: spot.parent,
                before: spot.before !== null && removed.includes(spot.before) ? previousSibling : spot.before,
                after: spot.after !== null && removed.includes(spot.after) ? nextSibling : spot.after,
            };
        }
    }
}

function holds(nodes: NodeList, node: Node): boolean {
    return [...nodes].some((other) => other.contains(node));
}

/** After what the page does itself once it is drawn. */
function schedule(): void {
    if (!isScheduled) {
        isScheduled = true;
        void nextTick(settle);
    }
}

function settle(): void {
    isScheduled = false;
    const added = addedNodes;
    addedNodes = [];
    const dialog = [...document.querySelectorAll(OPEN_DIALOG)].at(-1) ?? null;

    if (arrival !== null) {
        if (dialog === null) {
            welcome(arrival);
        }
        return;
    }

    const focused = focusedElement();
    if (focused !== null) {
        const place = places.at(-1);
        if (place !== undefined) {
            place.isLost = false;
        }
        if (landing?.element === focused && performance.now() < landing.until) {
            const again = drawnAgain(landing.from, added);
            if (again !== null) {
                moveFocus(again);
            }
        }
        return;
    }

    while (places.at(-1)?.overlay?.isConnected === false) {
        places.pop();
        const place = places.at(-1);
        if (place !== undefined) {
            place.isLost = true;
        }
    }
    const place = places.at(-1);
    if (place === undefined || !place.isLost || place.isLeft || (dialog !== null && place.overlay !== dialog)) {
        return;
    }
    for (const target of targetsFrom(place, added)) {
        if (target !== null && moveFocus(target)) {
            // Only a list is drawn again in two steps.
            const isInRow = place.element.closest(ROW) !== null;
            landing = isInRow ? { element: target, from: place, until: performance.now() + REDRAWN_WITHIN_MS } : null;
            return;
        }
    }
}

/** Gives the focus to the title of a page that has just opened, unless someone chose another place. */
function welcome({ focused, hasActed, preventScroll }: NonNullable<typeof arrival>): void {
    const active = focusedElement();
    if (active !== null && active !== focused && (hasActed || active.closest(PAGE) !== null)) {
        arrival = null;
        return;
    }
    const title = titleOf(null);
    if (title !== null) {
        arrival = null;
        moveFocus(title, preventScroll);
    }
}

function* targetsFrom(place: Place, added: Node[]): Generator<HTMLElement | null> {
    const { element, overlay, spot } = place;
    if (element.isConnected && isHidden(element)) {
        yield titleOf(overlay);
        return;
    }
    if (element.isConnected) {
        yield element;
        // A grey button is still there to find with Tab: without a safe place beside it, the focus waits.
        if (![...elementsWithAction].some((busy) => busy.contains(element))) {
            yield anchorIn(element.closest(ROW));
            yield anchorIn(element.closest('section'));
        }
        return;
    }

    yield drawnAgain(place, added);

    const parent = spot?.parent instanceof Element && spot.parent.isConnected ? spot.parent : null;
    if (spot !== null && parent !== null) {
        const leftRow = element.closest(ROW);
        const list = parent.closest(LIST);
        const row = parent.closest(ROW);
        const anchors = [...(list?.querySelectorAll<HTMLElement>(ANCHOR) ?? [])];
        const isAnchored = anchors.length > 0 || leftRow?.querySelector(ANCHOR) != null;

        if (row !== null && !(list !== null && row.contains(list))) {
            yield* isAnchored ? [anchorIn(row)] : openersOf(row);
        }
        if (isAnchored) {
            yield* anchors.filter((anchor) => isBefore(anchor, parent, spot)).reverse();
        } else if (leftRow !== null && list !== null) {
            for (const sibling of siblingsOf(spot)) {
                yield* openersOf(sibling);
            }
        }

        yield anchorIn(parent.closest('section'));
        if (element.closest('section') !== null) {
            yield* siblingsOf(spot).filter((sibling) => sibling.matches('section')).map(anchorIn);
        }
        if (leftRow !== null) {
            yield list as HTMLElement | null;
        }
    }

    if (overlay === null) {
        // The one of another section or row says nothing about this place.
        yield [...document.querySelectorAll<HTMLElement>(`${PAGE} ${ANCHOR}`)].find((anchor) => anchor.closest(`section, ${ROW}`) === null) ?? null;
    }
    yield titleOf(overlay);
}

/** Whether this anchor comes before the place that an element left. */
function isBefore(anchor: Element, parent: Element, { after }: Spot): boolean {
    if (after === null && parent.contains(anchor)) {
        return true;
    }

    return ((after ?? parent).compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
}

/** From the nearest one, those that follow first. */
function siblingsOf({ before, after }: Spot): Element[] {
    const siblings: Node[] = [];
    for (let node = after; node !== null; node = node.nextSibling) {
        siblings.push(node);
    }
    for (let node = before; node !== null; node = node.previousSibling) {
        siblings.push(node);
    }

    return siblings.filter((node) => node instanceof Element);
}

function anchorIn(container: Element | null): HTMLElement | null {
    return container?.querySelector<HTMLElement>(ROW_OPENER) ?? null;
}

function openersOf(row: Element): (HTMLElement | null)[] {
    return [anchorIn(row), ...row.querySelectorAll<HTMLElement>(CONTROL)];
}

/** The same control, by its name, among what was just added to the page. */
function drawnAgain({ element, overlay }: Place, added: Node[]): HTMLElement | null {
    const name = nameOf(element);
    if (name === '') {
        return null;
    }

    return (
        added
            .filter((node) => node instanceof Element && node.isConnected)
            .flatMap((node) => [node as HTMLElement, ...(node as Element).querySelectorAll<HTMLElement>(element.localName)])
            .find((other) => other.localName === element.localName && nameOf(other) === name && other.closest(OVERLAY) === overlay) ?? null
    );
}

function nameOf(element: Element): string {
    return element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '';
}

/** Null while it has no text: a screen reader would say nothing. */
function titleOf(overlay: Element | null): HTMLElement | null {
    const title =
        overlay === null
            ? document.querySelector<HTMLElement>(`${PAGE} h1`)
            : document.getElementById(overlay.getAttribute('aria-labelledby') ?? '');

    return title?.textContent?.trim() ? title : null;
}

function isHidden(element: Element): boolean {
    return element.isConnected && !element.checkVisibility({ visibilityProperty: true });
}

/** What has the focus and can be used. */
function focusedElement(): Element | null {
    const active = document.activeElement;

    return active === null || active === document.body || !active.isConnected || active.matches(':disabled') ? null : active;
}

/** Returns whether the browser accepted. Someone who taps or clicks keeps the view where it is. */
function moveFocus(target: HTMLElement, preventScroll = !isByKeyboard): boolean {
    if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) {
        target.tabIndex = -1;
    }
    isMovingFocus = true;
    target.focus({ preventScroll });
    isMovingFocus = false;

    return focusedElement() === target;
}
