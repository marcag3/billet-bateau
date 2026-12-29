import {
    askUntilSessionStays,
    buildJsonHeaders,
    fetchFromServer,
    fetchWith419Retry,
    getCsrfHeaders,
    readServerAnswer,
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

    return askUntilSessionStays(async () => {
        const response = await fetchFromServer(path, {
            method: 'GET',
            credentials: 'same-origin',
            headers: buildPublicHeaders(),
            signal: options.signal,
        });

        return readServerAnswer(path, response);
    });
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

    return readServerAnswer(path, response);
}
