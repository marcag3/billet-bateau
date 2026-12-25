import {
    buildJsonHeaders,
    fetchFromServer,
    fetchWith419Retry,
    getCsrfHeaders,
    parseJsonPayload,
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
    }).then(async (response) => {
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`, { cause: response });
        }
        return response.json();
    });
}

export type PublicApiErrorPayload = {
    message?: string;
    errors?: Record<string, string[]>;
};

export class PublicApiRequestError extends Error {
    readonly status: number;

    readonly payload: PublicApiErrorPayload;

    constructor(message: string, status: number, payload: PublicApiErrorPayload) {
        super(message);
        this.name = 'PublicApiRequestError';
        this.status = status;
        this.payload = payload;
    }
}

/** HTTP status of a failed public request, null when there was no answer. */
export function publicApiErrorStatus(error: unknown): number | null {
    if (error instanceof PublicApiRequestError) {
        return error.status;
    }

    return error instanceof Error && error.cause instanceof Response ? error.cause.status : null;
}

export function formatPublicApiErrorMessage(payload: PublicApiErrorPayload): string {
    const errors = payload.errors;
    if (errors != null && typeof errors === 'object') {
        for (const msgs of Object.values(errors)) {
            if (Array.isArray(msgs) && msgs.length > 0 && typeof msgs[0] === 'string') {
                return msgs[0];
            }
        }
    }
    if (typeof payload.message === 'string' && payload.message.length > 0) {
        return payload.message;
    }
    return '';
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

    const json = (await parseJsonPayload(response)) as PublicApiErrorPayload & Record<string, unknown>;

    if (!response.ok) {
        const detail = formatPublicApiErrorMessage(json);
        const message =
            detail.length > 0 ? detail : `HTTP ${String(response.status)}`;
        throw new PublicApiRequestError(message, response.status, json);
    }

    return json;
}

