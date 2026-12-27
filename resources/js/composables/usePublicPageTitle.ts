import { watch } from 'vue';

/** The `APP_NAME` of the server, which its pages carry. */
function appName(): string {
    return document.querySelector<HTMLMetaElement>('meta[name="application-name"]')?.content ?? '';
}

/**
 * Names the tab after the page, and follows its changes. Every page of the public site calls it.
 *
 * Null leaves the name of the app alone, and undefined keeps the current title while the page does not know its own.
 */
export function usePublicPageTitle(pageTitle: () => string | null | undefined): void {
    watch(
        pageTitle,
        (title) => {
            if (title !== undefined) {
                document.title = title ? `${title} – ${appName()}` : appName();
            }
        },
        { immediate: true },
    );
}
