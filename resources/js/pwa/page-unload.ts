/** What has something to lose now, on the page or in a question over it. */
const holders = new Set<symbol>();
let isUnloadingAnyway = false;

/** The browser asks in its own words. */
function holdUnload(event: BeforeUnloadEvent): void {
    if (!isUnloadingAnyway) {
        event.preventDefault();
    }
}

/** Listens only while something would be lost: with this listener, browsers do not keep the page for a quick Back. */
export function askBeforeUnload(holder: symbol, hasSomethingToLose: boolean): void {
    if (hasSomethingToLose) {
        holders.add(holder);
        window.addEventListener("beforeunload", holdUnload);
    } else if (holders.delete(holder) && holders.size === 0) {
        window.removeEventListener("beforeunload", holdUnload);
    }
}

/**
 * For a page load that the app decides by itself, such as for a new version: nobody may be there to answer. The buttons
 * « Recharger » do without it: whoever clicks one can still go back to what they typed.
 */
export function unloadWithoutAsking(load: () => void): void {
    isUnloadingAnyway = true;
    // The browser may keep this page, and show it again.
    window.addEventListener("pageshow", () => (isUnloadingAnyway = false), { once: true });
    load();
}
