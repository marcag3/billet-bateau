import { flushPromises } from '@vue/test-utils';
import { vi } from 'vitest';

/** Waits for the transitions of the dialogs, which last 300 ms. Needs the fake timers. */
export async function settleDialogs(): Promise<void> {
    await flushPromises();
    await vi.advanceTimersByTimeAsync(400);
    await flushPromises();
}

export function pressEscape(): void {
    for (const kind of ['keydown', 'keyup']) {
        (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent(kind, { key: 'Escape', keyCode: 27, bubbles: true }),
        );
    }
}

/** The confirmation on top of a form. */
export const question = () => document.querySelector<HTMLElement>('[role="alertdialog"]');

/** The first button with this name, without the icons, whose names are text. */
export function button(name: string): HTMLButtonElement {
    return [...document.querySelectorAll<HTMLButtonElement>('button')].find((element) => {
        const copy = element.cloneNode(true) as Element;
        copy.querySelectorAll('.q-icon').forEach((icon) => icon.remove());
        return (element.getAttribute('aria-label') ?? copy.textContent?.trim()) === name;
    }) as HTMLButtonElement;
}
