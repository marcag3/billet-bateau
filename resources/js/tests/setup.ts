import { createPinia, setActivePinia } from 'pinia';
import type { App } from 'vue';
import { afterAll, afterEach, beforeEach, vi } from 'vitest';
import { keepFocus } from '../utilities/focus-keeper';

/** One second by default: the transitions of two dialogs take longer when the computer is busy. */
const { waitFor } = vi;
vi.waitFor = (callback, options = 5_000) => waitFor(callback, options);

type AppElement = Element & { __vue_app__?: App };

const NOTICES_ID = 'q-notify';

/** Every test starts with empty stores, which a component finds without the plugin. */
beforeEach(() => {
    setActivePinia(createPinia());
});

/** As in the app: a control that leaves the page gives its focus to another. */
let stopKeepingFocus: () => void;
beforeEach(() => {
    stopKeepingFocus = keepFocus();
});
afterEach(() => stopKeepingFocus());

/**
 * Every test starts on an empty page. Runs after the `afterEach` of the test files.
 *
 * `$q.dialog()` mounts an app of its own, that `enableAutoUnmount` does not know: a question that a test leaves
 * open keeps its 300 ms transition, which then fires in a later test or after the end of the DOM.
 */
afterEach(() => {
    for (const element of [...document.body.children] as AppElement[]) {
        // Quasar mounts the notifications once for the whole file.
        if (element.id !== NOTICES_ID) {
            element.__vue_app__?.unmount();
            element.remove();
        }
    }
});

/**
 * A notice leaves 6 seconds after it came, and Quasar then measures its element: this fails when the DOM of the file is
 * gone meanwhile. Without the element, Quasar measures nothing.
 */
afterAll(() => {
    for (const element of document.querySelectorAll<AppElement>(`#${NOTICES_ID}`)) {
        element.__vue_app__?.unmount();
    }
});

// The collections of the tests are in memory: `writeTogether()` saves in them.
vi.mock('@tanstack/powersync-db-collection', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    PowerSyncTransactor: (await import('./mocks/in-memory-transactor')).InMemoryTransactor,
}));
