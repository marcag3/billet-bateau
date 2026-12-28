import {
    buildJsonHeaders,
    fetchFromServer,
    fetchWith419Retry,
    getCsrfHeaders,
    JsonRequestError,
    parseJsonPayload,
    ServerUnreachableError,
    UnexplainedRequestError,
} from './http.client';
import { i18n } from '../utilities/i18n';

/** The server words its errors in the language of the page, not in the one of the browser. */
function buildPublicHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
    return buildJsonHeaders(
        { 'Accept-Language': i18n.global.locale.value, ...extraHeaders },
        { includeRequestedWith: true },
    );
}

export function fetchPublicJson(
    path: string,
    options: { signal?: AbortSignal } = {},
): Promise<unknown> {
    if (path.startsWith('/api/') !== true) {
        return Promise.reject(new Error('[publicApi] path must be under /api/'));
    }

    return fetchFromServer(path, {
        method: 'GET',
        credentials: 'same-origin',
        headers: buildPublicHeaders(),
        signal: options.signal,
    }).then((response) => readPublicAnswer(path, response));
}

type PublicApiErrorPayload = {
    message?: unknown;
    errors?: Record<string, string[]> | null;
};

/** The first refused field says more than the message, which also counts the other ones. */
function publicRequestError(url: string, status: number, { message, errors }: PublicApiErrorPayload): JsonRequestError {
    const fieldErrors = errors ?? {};
    const sentence = Object.values(fieldErrors)[0]?.[0] ?? message;

    return typeof sentence === 'string' && sentence !== ''
        ? new JsonRequestError(sentence, status, fieldErrors)
        : new UnexplainedRequestError(url, status);
}

/**
 * Rejects with the errors that `describeError()` knows. An answer without error that is not JSON does not come from
 * the app, but from something in between, such as the login page of a Wi-Fi: nothing was read or changed.
 */
async function readPublicAnswer(url: string, response: Response): Promise<unknown> {
    if (!response.ok) {
        throw publicRequestError(url, response.status, await parseJsonPayload(response));
    }

    if (response.status === 204) {
        return {};
    }

    try {
        return await response.json();
    } catch (cause) {
        throw new ServerUnreachableError(url, { cause });
    }
}

export function postPublicJson(
    path: string,
    body: unknown,
    options: { signal?: AbortSignal } = {},
): Promise<unknown> {
    return sendPublicJson('POST', path, body, options);
}

export async function sendPublicJson(
    method: 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body: unknown = {},
    options: { signal?: AbortSignal } = {},
): Promise<unknown> {
    if (path.startsWith('/api/') !== true) {
        return Promise.reject(new Error('[publicApi] path must be under /api/'));
    }

    const response = await fetchWith419Retry(path, {
        method,
        credentials: 'same-origin',
        headers: buildPublicHeaders({
            'Content-Type': 'application/json',
            ...getCsrfHeaders(),
        }),
        body: JSON.stringify(body),
        signal: options.signal,
    });

    return readPublicAnswer(path, response);
}
