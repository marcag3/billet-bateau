import { APP_PAGE_HEADER, STAFF_PAGE } from '../pwa/constants';

/** The origins of the photos of the app, separated by spaces. */
export const IMAGE_ORIGINS_HEADER = 'X-App-Image-Origins';

/** Past this, the page stored on the device opens instead of a network that hardly works. */
export const SHELL_TIMEOUT_MS = 4_000;

export const SHELL_URL = '/app/';

const GATEWAY_STATUSES = [502, 503, 504];

/**
 * Prefers the page of the server, and falls back to the one stored on the device when the server is out
 * of reach: no network, no answer in time, or an error of the gateway in front of it.
 *
 * @param fetchPage
 * @param matchStoredShell
 */
export async function respondWithShell(
    fetchPage: () => Promise<Response>,
    matchStoredShell: () => Promise<Response | undefined>,
): Promise<Response> {
    const page = fetchPage();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const patience = new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), SHELL_TIMEOUT_MS);
    });

    const answer = await Promise.race([page.catch(() => null), patience]);
    clearTimeout(timeout);

    if (answer !== null && !GATEWAY_STATUSES.includes(answer.status)) {
        return answer;
    }

    return (await matchStoredShell()) ?? page;
}

/**
 * The page to store on the device. Rejects when something else answers, such as the login page of a Wi-Fi: the
 * installation then fails, the version before stays, and the browser tries again later.
 */
export async function fetchShell(): Promise<Response> {
    const page = await fetch(SHELL_URL, { cache: 'reload' });

    if (!page.ok || page.headers.get(APP_PAGE_HEADER) !== STAFF_PAGE) {
        throw new Error(`${SHELL_URL} did not answer with the page of the app: HTTP ${page.status}`);
    }

    // A copy: the browser refuses to open a page with an answer that was redirected, here to the sign-in.
    return new Response(await page.blob(), { headers: page.headers });
}

/** A plugin of Workbox: the installation fails when something else answers in place of a file of the build. */
export const buildFilesOnly = {
    async cacheWillUpdate({ response }: { response: Response }): Promise<Response | null> {
        const isPage = (response.headers.get('Content-Type') ?? '').startsWith('text/html');

        return response.ok && !isPage ? response : null;
    },
};
