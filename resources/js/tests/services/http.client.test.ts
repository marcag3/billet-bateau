import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { login, logout } from '../../models/auth.api';
import {
    dropRequestsOfEndedSession,
    fetchFromServer,
    getCsrfHeaders,
    InterceptedAnswerError,
    nameRequestsWith,
    OWNER_HEADER,
    requestJson,
    sendJson,
    ServerUnreachableError,
    UnexplainedRequestError,
} from '../../services/http.client';
import { describeError } from '../../utilities/describe-error';
import { APP_AUTH_EXPIRED_EVENT } from '../../utilities/events';
import { i18n } from '../../utilities/i18n';

describe('CSRF headers', () => {
    beforeEach(() => {
        document.head.innerHTML = '<meta name="csrf-token" content="token-of-the-page-load">';
        document.cookie = 'XSRF-TOKEN=current';
    });

    afterEach(() => {
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        vi.unstubAllGlobals();
    });

    it('follows the session cookie rather than the token of the page load', () => {
        expect(getCsrfHeaders()).toEqual({ 'X-XSRF-TOKEN': 'current' });
    });

    it('retries with the new token after a 419', async () => {
        const sentTokens: (string | null)[] = [];
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string, init: RequestInit) => {
                if (url === '/sanctum/csrf-cookie') {
                    document.cookie = 'XSRF-TOKEN=renewed';
                    return new Response(null, { status: 204 });
                }
                sentTokens.push(new Headers(init.headers).get('X-XSRF-TOKEN'));
                return new Response('{}', { status: sentTokens.length === 1 ? 419 : 200 });
            }),
        );

        await requestJson('/api/anything', { method: 'POST', withCsrf: true });

        expect(sentTokens).toEqual(['current', 'renewed']);
    });
});

it('asks for messages in the language of the app', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    i18n.global.locale.value = 'fr';

    await requestJson('/api/anything');

    expect(new Headers(fetchMock.mock.calls[0]![1].headers).get('Accept-Language')).toBe('fr');

    i18n.global.locale.value = 'en';
    vi.unstubAllGlobals();
});

describe('the person whom a request is for', () => {
    const owners: (string | null)[] = [];
    let holdCsrf: Promise<void>;

    beforeEach(() => {
        owners.length = 0;
        document.cookie = 'XSRF-TOKEN=current';
        holdCsrf = Promise.resolve();
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string, init: RequestInit) => {
                if (url === '/sanctum/csrf-cookie') {
                    await holdCsrf;
                    return new Response(null, { status: 204 });
                }
                owners.push(new Headers(init.headers).get(OWNER_HEADER));

                return new Response('{}', { status: owners.length === 1 ? 419 : 200 });
            }),
        );
    });

    afterEach(() => {
        nameRequestsWith(() => null);
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        vi.unstubAllGlobals();
    });

    it('is the one who asked, even if this tab follows someone else before the request leaves', async () => {
        let person = 'alex';
        let release = (): void => undefined;
        holdCsrf = new Promise((resolve) => (release = resolve));
        nameRequestsWith(() => person);

        const save = sendJson('PUT', '/api/auth/profile', { name: 'Alex' });
        person = 'luc';
        release();
        await save;

        expect(owners).toEqual(['alex', 'alex']);
    });

    it('is nobody when this tab knows nobody, which refuses the session of anyone', async () => {
        nameRequestsWith(() => null);

        await requestJson('/api/anything');

        expect(owners[0]).toBe('');
    });

    it('is also named when they sign out', async () => {
        nameRequestsWith(() => 'alex');

        await logout().catch(() => undefined);

        expect(owners[0]).toBe('alex');
    });
});

it('says that the session changed, not that the network is missing, for a request dropped by it', async () => {
    vi.stubGlobal(
        'fetch',
        vi.fn((_url: string, { signal }: RequestInit) =>
            new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)))),
    );
    const save = sendJson('PUT', '/api/auth/profile', {}).catch((error: unknown) => error);

    dropRequestsOfEndedSession();

    expect(describeError(await save, 'x')).toContain('The session on this device changed');
    vi.unstubAllGlobals();
});

it.each([
    ['', {}, true],
    [', unless it says that it has no session', { isSessionless: true }, false],
])('drops the answer of any request once the session changed%s', async (_case, options, isDropped) => {
    let signal: AbortSignal | null | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
        signal = init.signal;

        return new Response('{}');
    }));
    await fetchFromServer('/anything', options);

    dropRequestsOfEndedSession();

    expect(signal?.aborted).toBe(isDropped);
    vi.unstubAllGlobals();
});

describe('the answer to a request of staff', () => {
    const onSessionExpired = vi.fn();
    const serverAnswers = (answer: () => Response) =>
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => (url === '/sanctum/csrf-cookie' ? new Response(null, { status: 204 }) : answer())),
        );

    beforeEach(() => {
        onSessionExpired.mockClear();
        window.addEventListener(APP_AUTH_EXPIRED_EVENT, onSessionExpired);
    });

    afterEach(() => {
        window.removeEventListener(APP_AUTH_EXPIRED_EVENT, onSessionExpired);
        vi.unstubAllGlobals();
    });

    it.each([
        ['the page of a Wi-Fi', '<html>Sign in</html>'],
        ['nothing', ''],
        ['a JSON text', '"ok"'],
        ['a JSON null', 'null'],
    ])('does not come from the app when a success holds %s', async (_case, body) => {
        serverAnswers(() => new Response(body));

        await expect(requestJson('/api/anything')).rejects.toBeInstanceOf(ServerUnreachableError);
    });

    it.each(['[]', '"up"', '<html>'])('does not come from the app when a success holds %s', async (body) => {
        serverAnswers(() => new Response(body));

        await expect(requestJson('/api/anything')).rejects.toBeInstanceOf(InterceptedAnswerError);
    });

    it('is a success without a content on 204', async () => {
        serverAnswers(() => new Response(null, { status: 204 }));

        await expect(requestJson('/api/anything', { method: 'DELETE' })).resolves.toEqual({});
    });

    it.each(['<html>', 'null', '{"message":""}'])('has no sentence for people when an error holds %s', async (body) => {
        serverAnswers(() => new Response(body, { status: 500 }));

        const request = requestJson('/api/anything');

        await expect(request).rejects.toBeInstanceOf(UnexplainedRequestError);
        await expect(request).rejects.toMatchObject({ status: 500 });
    });

    it('gives the first field that the server refuses rather than the message that counts the others', async () => {
        const errors = { name: ['Too long.'], email: ['Taken.'] };
        serverAnswers(() => Response.json({ message: 'Too long. (and 1 more error)', errors }, { status: 422 }));

        await expect(requestJson('/api/anything')).rejects.toMatchObject({ message: 'Too long.', fieldErrors: errors });
    });

    it('says that the session expired on 401, and not when the password is wrong', async () => {
        serverAnswers(() => Response.json({ message: 'Unknown account.' }, { status: 422 }));
        await expect(login({ email: 'a@example.com', password: 'wrong' })).rejects.toThrow('Unknown account.');
        expect(onSessionExpired).not.toHaveBeenCalled();

        serverAnswers(() => Response.json({ message: 'Unauthenticated.' }, { status: 401 }));
        await expect(requestJson('/api/anything')).rejects.toThrow('Unauthenticated.');
        expect(onSessionExpired).toHaveBeenCalledOnce();
    });
});

describe('a server that never answers', () => {
    let limits: { ms: number; end: AbortController }[] = [];

    /** Like the browser: without an answer until the signal of the request stops it. */
    const waitForever = (signal: AbortSignal | null | undefined) =>
        new Promise<never>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason as Error));
        });
    const reachLimit = () => limits.at(-1)!.end.abort(new DOMException('signal timed out', 'TimeoutError'));

    beforeEach(() => {
        limits = [];
        vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
            const end = new AbortController();
            limits.push({ ms, end });

            return end.signal;
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('is out of reach once the time is over', async () => {
        vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => waitForever(init.signal)));

        const request = requestJson('/api/anything');
        reachLimit();

        await expect(request).rejects.toBeInstanceOf(ServerUnreachableError);
    });

    it('is out of reach too when its answer began and never ends', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async (_url: string, init: RequestInit) => {
                const body = new ReadableStream({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode('{"results":['));
                        init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
                    },
                });

                return new Response(body);
            }),
        );

        const request = requestJson('/api/anything');
        await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
        reachLimit();

        const error: unknown = await request.catch((reason: unknown) => reason);
        expect(error).toBeInstanceOf(ServerUnreachableError);
        expect(error).not.toBeInstanceOf(InterceptedAnswerError);
    });

    it('has more time for a request that takes long to leave on a weak network', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));

        await fetchFromServer('/api/anything');
        await fetchFromServer('/api/anything', { method: 'POST', body: 'é'.repeat(100_000) });
        await fetchFromServer('/api/anything', { method: 'PUT', body: new Blob(['x'.repeat(200_000)]) });

        const [empty, text, file] = limits.map(({ ms }) => ms);
        expect([text! - empty!, file! - empty!]).toEqual([20_000, 20_000]);
    });

    it.each(['before', 'after'])('leaves the request to whoever stops it %s it begins', async (moment) => {
        vi.stubGlobal(
            'fetch',
            vi.fn((_url: string, { signal }: RequestInit) => (signal?.aborted ? Promise.reject(signal.reason as Error) : waitForever(signal))),
        );
        const closing = new AbortController();

        if (moment === 'before') {
            closing.abort();
        }
        const request = requestJson('/api/anything', { signal: closing.signal });
        closing.abort();

        await expect(request).rejects.toBeInstanceOf(ServerUnreachableError);
    });

    it('does not hold the next requests when it was asked for a new CSRF token', async () => {
        let isTokenGiven = false;
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string, init: RequestInit) => {
                if (url === '/api/anything') {
                    return new Response('{}', { status: isTokenGiven ? 200 : 419 });
                }

                return waitForever(init.signal);
            }),
        );

        const request = requestJson('/api/anything').catch((error: unknown) => error);
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith('/sanctum/csrf-cookie', expect.anything()));
        reachLimit();
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith('/app', expect.anything()));
        reachLimit();

        expect(await request).toMatchObject({ status: 419 });
        isTokenGiven = true;
        await expect(requestJson('/api/anything')).resolves.toEqual({});
    });
});
