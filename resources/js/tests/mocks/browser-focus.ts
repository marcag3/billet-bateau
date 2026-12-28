import { vi } from 'vitest';

/** What Chromium does to a disabled button. The DOM of the tests leaves it the focus. `vi.restoreAllMocks()` ends it. */
export function dropFocusOfDisabled(): void {
    let prototype: object = document;
    while (!Object.hasOwn(prototype, 'activeElement')) {
        prototype = Object.getPrototypeOf(prototype) as object;
    }
    const { get } = Object.getOwnPropertyDescriptor(prototype, 'activeElement')!;
    vi.spyOn(document, 'activeElement', 'get').mockImplementation(() => {
        const active = get!.call(document);
        return active?.disabled ? document.body : active;
    });
}
