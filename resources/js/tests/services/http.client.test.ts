import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { login } from '../../models/auth.api';
import { getCsrfHeaders, InterceptedAnswerError, requestJson, ServerUnreachableError, UnexplainedRequestError } from '../../services/http.client';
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
