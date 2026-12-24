import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCsrfHeaders, requestJson } from '../../services/http.client';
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
