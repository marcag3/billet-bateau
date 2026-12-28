import { nextTick, type ComponentPublicInstance } from 'vue';

/**
 * Goes to the first field with an error, and shows its message with it. `AppForm` does it after each refused submit:
 * call it only outside of one.
 *
 * @param form Or a component around the fields, for a dialog without a form.
 * @returns Whether there is one.
 */
export async function focusFirstInvalidField(form: ComponentPublicInstance | null): Promise<boolean> {
    await nextTick();
    const root = form?.$el as HTMLElement | undefined;
    const control = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!root || !control) {
        return false;
    }
    control.focus();
    keepInView(control, root);

    return true;
}

/**
 * The browser only brings the control into view, without the message under it. Then a panel that opens, or the keyboard
 * of a phone, moves or covers both: this follows them until the person does something.
 */
function keepInView(control: HTMLElement, root: HTMLElement): void {
    const field = control.closest<HTMLElement>('.q-field') ?? control;
    // Quasar writes the message in the field, but some components write their own next to it.
    const messages = (control.getAttribute('aria-describedby')?.split(' ') ?? []).flatMap((id) => {
        const message = document.getElementById(id);
        return message === null || field.contains(message) ? [] : [message];
    });
    // The app bar covers the top of a page. It hides on the way down, and comes back on the way up.
    const appBar = field.closest('.q-dialog') ? null : document.querySelector<HTMLElement>('.q-header');

    function show(): void {
        // The field last: it matters more when both do not fit.
        for (const part of [...messages, field]) {
            if (!isInView(part)) {
                part.style.scrollMarginTop = `${appBar?.offsetHeight ?? 0}px`;
                part.scrollIntoView({ block: isKeyboardOpen() ? 'start' : 'nearest' });
            }
        }
    }

    show();

    const stopped = new AbortController();
    const { signal } = stopped;
    const observer = new ResizeObserver(show);
    observer.observe(root);
    signal.addEventListener('abort', () => observer.disconnect());
    window.visualViewport?.addEventListener('resize', show, { signal });
    control.addEventListener('blur', () => stopped.abort(), { signal });
    for (const action of ['keydown', 'pointerdown', 'wheel']) {
        window.addEventListener(action, () => stopped.abort(), { signal, capture: true, passive: true });
    }
}

/** Whether nothing cuts or covers its top and its bottom: the window, a dialog that scrolls, the app bar, the keyboard. */
function isInView(element: HTMLElement): boolean {
    const { left, width, top, bottom, height } = element.getBoundingClientRect();
    if (height === 0) {
        return true;
    }
    const viewport = window.visualViewport;
    if (viewport && bottom > viewport.offsetTop + viewport.height) {
        return false;
    }

    return [top + 1, bottom - 1].every((y) => element.contains(document.elementFromPoint(left + width / 2, y)));
}

function isKeyboardOpen(): boolean {
    return (window.visualViewport?.height ?? window.innerHeight) < window.innerHeight - 1;
}
