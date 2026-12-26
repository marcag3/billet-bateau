import { builtinEnvironments, type Environment } from 'vitest/runtime';

const happyDom = builtinEnvironments['happy-dom'];

/**
 * happy-dom, with a process that stays alive a little longer than the DOM.
 *
 * A timer that outlives its test (such as the 155 ms one of QLayout) fails with `document is not defined`
 * only when it fires between the end of the DOM and the end of the process: a rare, random failure.
 * This wait, longer than the 300 ms transition of a Quasar dialog, makes it fail on every run, with the name of
 * its test file.
 */
export default {
    ...happyDom,
    async setup(global, options) {
        const { teardown } = await happyDom.setup(global, options);

        return {
            async teardown(global) {
                await teardown(global);
                // eslint-disable-next-line no-restricted-globals -- No result to wait for: this gives the late timers time to fire.
                await new Promise((resolve) => setTimeout(resolve, 400));
            },
        };
    },
} satisfies Environment;
