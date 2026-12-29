import { readCookieValue } from '../utilities/cookies';
import { APP_AUTH_EXPIRED_EVENT } from '../utilities/events';
import { i18n, translate } from '../utilities/i18n';
import { csrfCookie } from '../routes/sanctum';

const API_HEADERS = {
    Accept: 'application/json',
};

/**
 * Each request belongs to the session of the browser, and a change of session drops its answer. `isSessionless` is for
 * an address whose answer never sets the cookie of the session: no other answer can put an ended session back.
 */
type ServerRequestInit = RequestInit & { isSessionless?: boolean };

type JsonRequestOptions = ServerRequestInit & { withCsrf?: boolean };

/** Read by `EnsureLocalDataOwner` on the server. */
export const OWNER_HEADER = 'X-Local-Data-Owner';

/** What it answers when the session belongs to someone else. */
export const OTHER_OWNER_STATUS = 409;

/** Whom this tab works for. None on the pages of guests, which say nothing. */
let readOwner: (() => string | null) | null = null;

/** Aborted at each change of session on this device. */
let session = new AbortController();

/**
 * From then on, each request of the staff app says whom it is for. The server refuses it under the session of someone
 * else, who may sign in from another tab while it leaves.
 */
export function nameRequestsWith(reader: () => string | null): void {
    readOwner = reader;
}

/** Empty when this tab knows nobody: the server then refuses the session of anyone. */
export function ownerHeaders(): Record<string, string> {
    return readOwner === null ? {} : { [OWNER_HEADER]: readOwner() ?? '' };
}

/**
 * To call when someone signed in or out on this device. An answer to a request of the session before would put the
 * cookie of that session back, in place of the one of whoever is signed in now: the browser must not receive it.
 */
export function dropRequestsOfEndedSession(): void {
    session.abort(new SessionChangedError());
    session = new AbortController();
}

let inflightCsrfRefreshPromise: Promise<boolean> | null = null;

function dispatchAuthExpiredEvent() {
    if (typeof window === 'undefined') {
        return;
    }

    window.dispatchEvent(new CustomEvent(APP_AUTH_EXPIRED_EVENT));
}

function getCsrfTokenFromMeta() {
    return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? '';
}

function setCsrfTokenMeta(token: string) {
    if (!token) {
        return;
    }

    const existingMeta = document.querySelector('meta[name="csrf-token"]');
    if (existingMeta) {
        existingMeta.setAttribute('content', token);
        return;
    }

    const metaTag = document.createElement('meta');
    metaTag.setAttribute('name', 'csrf-token');
    metaTag.setAttribute('content', token);
    document.head.append(metaTag);
}

/**
 * The cookie follows the session. The meta tag keeps the token of the page load, which is stale once
 * someone signs in, here or in another tab; Laravel would read it first if both were sent.
 */
export function getCsrfHeaders(): Record<string, string> {
    const xsrfToken = readCookieValue('XSRF-TOKEN');
    if (xsrfToken.length > 0) {
        return { 'X-XSRF-TOKEN': xsrfToken };
    }

    const csrfToken = getCsrfTokenFromMeta();
    return csrfToken.length > 0 ? { 'X-CSRF-TOKEN': csrfToken } : {};
}

export function buildJsonHeaders(
    extraHeaders: Record<string, string> = {},
    { includeRequestedWith = false } = {},
) {
    return {
        ...API_HEADERS,
        // The server words its messages in the language of the app.
        'Accept-Language': i18n.global.locale.value,
        ...(includeRequestedWith ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
        ...extraHeaders,
    };
}

async function refreshCsrfFromAppLayout() {
    const response = await fetchFromServer('/app', {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
            Accept: 'text/html',
            'Cache-Control': 'no-cache',
        },
    });

    if (!response.ok) {
        return false;
    }

    const appHtml = await response.text();
    const parsedDocument = new DOMParser().parseFromString(appHtml, 'text/html');
    const freshToken = parsedDocument.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? '';

    if (freshToken.length === 0) {
        return false;
    }

    setCsrfTokenMeta(freshToken);
    return true;
}

export async function refreshCsrfSource() {
    if (inflightCsrfRefreshPromise !== null) {
        return inflightCsrfRefreshPromise;
    }

    inflightCsrfRefreshPromise = (async () => {
        try {
            const sanctumResponse = await fetchFromServer(csrfCookie.url(), {
                method: 'GET',
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                },
            });

            if (sanctumResponse.ok && readCookieValue('XSRF-TOKEN').length > 0) {
                return true;
            }
        } catch {
            // Ignore and fall back to reloading the app layout HTML.
        }

        try {
            return await refreshCsrfFromAppLayout();
        } catch {
            return false;
        }
    })().finally(() => {
        inflightCsrfRefreshPromise = null;
    });

    return inflightCsrfRefreshPromise;
}

/** The server stops working on a request after 30 s (`config/octane.php`): the rest is for a slow connection. */
const ANSWER_LIMIT_MS = 60_000;

/**
 * 10 kB/s, for what is too large to leave during the limit above, such as an image: its form waits meanwhile. `fetch`
 * does not tell whether a request moves.
 */
const SENT_BYTES_PER_MS = 10;

function sendLimitMs(body: RequestInit['body']): number {
    const size = typeof body === 'string' || body instanceof Blob ? new Blob([body]).size : 0;

    return Math.ceil(size / SENT_BYTES_PER_MS);
}

/** `AbortSignal.any()`, which Safari only has since 17.4. */
function anySignal(signals: AbortSignal[]): AbortSignal {
    const either = new AbortController();

    for (const signal of signals) {
        const stop = () => either.abort(signal.reason);

        if (signal.aborted) {
            stop();
        } else {
            signal.addEventListener('abort', stop, { signal: either.signal });
        }
    }

    return either.signal;
}

/**
 * `fetch`, except that a request without an answer rejects with a `ServerUnreachableError`: the error of the
 * browser has another text in each one, and none for people.
 *
 * A network can accept a request and never answer: every request ends after a while, the reading of its answer
 * included. The signal of the caller can only end it earlier, and so does a change of session, unless `isSessionless`.
 */
export async function fetchFromServer(
    url: string,
    { signal, isSessionless = false, ...init }: ServerRequestInit = {},
): Promise<Response> {
    const limit = AbortSignal.timeout(ANSWER_LIMIT_MS + sendLimitMs(init.body));

    try {
        // eslint-disable-next-line no-restricted-globals -- The only one: it has the limit of time.
        return await fetch(url, {
            ...init,
            signal: anySignal([limit, ...(signal ? [signal] : []), ...(isSessionless ? [] : [session.signal])]),
        });
    } catch (cause) {
        throw unansweredError(url, cause);
    }
}

/** To call before a request that changes something: the server then accepts it. */
export async function ensureCsrfCookie({ signal }: { signal?: AbortSignal } = {}): Promise<void> {
    const response = await fetchFromServer(csrfCookie.url(), {
        signal,
        method: 'GET',
        credentials: 'same-origin',
        headers: buildJsonHeaders({}, { includeRequestedWith: true }),
    });

    if (!response.ok) {
        throw new JsonRequestError(translate('auth.unableInitCsrf'), response.status);
    }
}

/**
 * Same-origin fetch with a single 419 CSRF retry (mirrors Sanctum / meta refresh flow).
 *
 * @param {string} url
 * @param {ServerRequestInit} [init]
 * @param {boolean} [hasRetried]
 * @returns {Promise<Response>}
 */
export async function fetchWith419Retry(
    url: string,
    init: ServerRequestInit = {},
    hasRetried = false,
): Promise<Response> {
    const response = await fetchFromServer(url, {
        credentials: 'same-origin',
        ...init,
    });

    if (response.status === 419 && !hasRetried) {
        const csrfWasRefreshed = await refreshCsrfSource();
        if (csrfWasRefreshed) {
            return fetchWith419Retry(url, withFreshCsrfHeaders(init), true);
        }
    }

    return response;
}

function headersInitToRecord(headers: HeadersInit | undefined): Record<string, string> {
    if (headers == null) {
        return {};
    }
    if (headers instanceof Headers) {
        return Object.fromEntries(headers.entries());
    }
    if (Array.isArray(headers)) {
        return Object.fromEntries(headers);
    }
    return { ...headers };
}

function withFreshCsrfHeaders(init: ServerRequestInit): ServerRequestInit {
    const headers = headersInitToRecord(init.headers);
    delete headers['X-CSRF-TOKEN'];
    delete headers['X-XSRF-TOKEN'];

    return { ...init, headers: { ...headers, ...getCsrfHeaders() } };
}

/** The server answered, with an error. A device that is offline gets a `ServerUnreachableError` instead. */
export class JsonRequestError extends Error {
    readonly status: number;

    /** What the server refused, by field. */
    readonly fieldErrors: Record<string, string[]>;

    constructor(message: string, status: number, fieldErrors: Record<string, string[]> = {}) {
        super(message);
        this.name = 'JsonRequestError';
        this.status = status;
        this.fieldErrors = fieldErrors;
    }
}

/** The server refused without a sentence for people. */
export class UnexplainedRequestError extends JsonRequestError {
    constructor(url: string, status: number) {
        super(`Request to ${url} failed with ${status}`, status);
    }
}

/** HTTP status of the answer, null when the server did not answer. */
export function requestErrorStatus(error: unknown): number | null {
    return error instanceof JsonRequestError ? error.status : null;
}

/** Nothing answered for the app: no network, no answer in time, or only a gateway or a Wi-Fi login page. */
export class ServerUnreachableError extends Error {
    constructor(url: string, options?: ErrorOptions) {
        super(`Failed to fetch ${url}`, options);
        this.name = 'ServerUnreachableError';
    }
}

/** Something in between answered in place of the app, such as the login page of a Wi-Fi: nothing was read or changed. */
export class InterceptedAnswerError extends ServerUnreachableError {}

/** Someone signed in or out on this device before the answer: the server may have done the work. */
export class SessionChangedError extends ServerUnreachableError {
    constructor() {
        super('the app server: the session of the device changed');
        this.name = 'SessionChangedError';
    }
}

/** For what only reads, whoever is signed in: a change of session drops the answer, and asks again. */
export async function askUntilSessionStays<T>(ask: () => Promise<T>): Promise<T> {
    for (;;) {
        try {
            return await ask();
        } catch (error) {
            if (!(error instanceof SessionChangedError)) {
                throw error;
            }
        }
    }
}

function unansweredError(url: string, cause: unknown): ServerUnreachableError {
    return cause instanceof SessionChangedError ? cause : new ServerUnreachableError(url, { cause });
}

/** The session, or its CSRF token, is no longer valid. */
export function isSessionStatus(status: number): boolean {
    return status === 401 || status === 419;
}

const GATEWAY_STATUSES = [502, 503, 504];

export function isGatewayStatus(status: number): boolean {
    return GATEWAY_STATUSES.includes(status);
}

/** Whether the request may succeed as it is once the network is back, or the server behind its gateway. */
export function isServerUnreachable(error: unknown): boolean {
    return (
        error instanceof ServerUnreachableError ||
        (error instanceof JsonRequestError && isGatewayStatus(error.status))
    );
}

/** The JSON of the answer, as an object, or null when there is none. Rejects when a success stops before its end. */
async function readJsonObject(url: string, response: Response): Promise<Record<string, unknown> | null> {
    const payload: unknown = await response.json().catch((cause: unknown) => {
        // The status of an error already tells what happened.
        if (response.ok && !(cause instanceof SyntaxError)) {
            throw unansweredError(url, cause);
        }

        return null;
    });

    return typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown> | null) : null;
}

/** The first refused field says more than the message, which also counts the other ones. */
function requestError(url: string, status: number, payload: Record<string, unknown> | null): JsonRequestError {
    const fieldErrors = (payload?.errors ?? {}) as Record<string, string[]>;
    const sentence = Object.values(fieldErrors)[0]?.[0] ?? payload?.message;

    return typeof sentence === 'string' && sentence !== ''
        ? new JsonRequestError(sentence, status, fieldErrors)
        : new UnexplainedRequestError(url, status);
}

/**
 * The only reader of what the server answers, for staff and for guests. Rejects with the errors that `describeError()`
 * knows. The app answers a success with an object in JSON, or with 204: anything else does not come from it.
 */
export async function readServerAnswer(url: string, response: Response): Promise<Record<string, unknown>> {
    if (response.status === 204) {
        return {};
    }

    const payload = await readJsonObject(url, response);

    if (!response.ok) {
        throw requestError(url, response.status, payload);
    }

    if (payload === null) {
        throw new InterceptedAnswerError(url);
    }

    return payload;
}

/** The health route of Laravel, which answers in JSON: no session, no database. */
const HEALTH_URL = '/up';

/**
 * Asks the server for its health, past the cache of the browser, to know whether the app answers. Rejects with a
 * `ServerUnreachableError` when nothing does, or something else, and with a `JsonRequestError` when the server fails.
 */
export async function probeServer(timeoutMs: number): Promise<void> {
    const response = await fetchFromServer(HEALTH_URL, {
        isSessionless: true,
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
    });

    await readServerAnswer(HEALTH_URL, response);
}

export async function requestJson(url: string, options: JsonRequestOptions = {}): Promise<Record<string, unknown>> {
    const { withCsrf, ...fetchOptions } = options;

    const response = await fetchWith419Retry(url, {
        ...fetchOptions,
        headers: buildJsonHeaders({
            ...ownerHeaders(),
            ...headersInitToRecord(fetchOptions.headers),
            ...(withCsrf ? getCsrfHeaders() : {}),
        }),
    });

    if (response.status === 401) {
        dispatchAuthExpiredEvent();
    }

    return readServerAnswer(url, response);
}

/** For a change that staff make on the server, and whose answer the page waits for. */
export async function sendJson(
    method: 'POST' | 'PUT' | 'DELETE',
    url: string,
    body?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
    // Before the wait: this tab may follow someone else meanwhile, and what is sent stays from the person before.
    const owner = ownerHeaders();
    await ensureCsrfCookie();

    return requestJson(url, {
        method,
        withCsrf: true,
        headers: { 'Content-Type': 'application/json', ...owner },
        body: JSON.stringify(body),
    });
}
