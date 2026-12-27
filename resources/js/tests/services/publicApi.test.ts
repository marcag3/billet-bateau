import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPublicJson, sendPublicJson } from '../../services/publicApi';
import { setLocale } from '../../utilities/i18n';

describe('public API requests', () => {
    afterEach(() => {
        setLocale('en');
        vi.unstubAllGlobals();
    });

    it('ask for the language chosen on the page', async () => {
        const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
        vi.stubGlobal('fetch', fetchMock);
        setLocale('fr');

        await fetchPublicJson('/api/public/programs');
        await sendPublicJson('POST', '/api/public/programs/lake/bookings');

        const languages = fetchMock.mock.calls.map(([, init]) => new Headers(init.headers).get('Accept-Language'));
        expect(languages).toEqual(['fr', 'fr']);
    });

    it('leave the sentence to the page when the server gives none', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 500 })));

        await expect(sendPublicJson('POST', '/api/public/programs/lake/bookings')).rejects.toMatchObject({
            status: 500,
            message: '',
        });
    });
});
