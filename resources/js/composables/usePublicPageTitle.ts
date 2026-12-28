import { onBeforeUnmount, shallowRef, watch } from 'vue';

/** The `APP_NAME` of the server, which its pages carry. */
function appName(): string {
    return document.querySelector<HTMLMetaElement>('meta[name="application-name"]')?.content ?? '';
}

type PageTitle = () => string | null | undefined;

/** The page, then the card that replaces its content while it is there. The last one names the tab. */
const pageTitles = shallowRef<PageTitle[]>([]);

/**
 * Names the tab after the page, and follows its changes. Every page of the public site calls it, or shows a
 * `PublicErrorCard`, which does.
 *
 * Null leaves the name of the app alone, and undefined keeps the current title while the page does not know its own.
 */
export function usePublicPageTitle(pageTitle: PageTitle): void {
    pageTitles.value = [...pageTitles.value, pageTitle];
    onBeforeUnmount(() => {
        pageTitles.value = pageTitles.value.filter((other) => other !== pageTitle);
    });

    watch(
        () => (pageTitles.value.at(-1) === pageTitle ? pageTitle() : undefined),
        (title) => {
            if (title !== undefined) {
                document.title = title ? `${title} – ${appName()}` : appName();
            }
        },
        { immediate: true },
    );
}
