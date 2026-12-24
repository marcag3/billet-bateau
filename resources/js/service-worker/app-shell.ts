/** Past this, the page stored on the device opens instead of a network that hardly works. */
export const SHELL_TIMEOUT_MS = 4_000;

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
