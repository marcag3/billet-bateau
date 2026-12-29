import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropRequestsOfEndedSession, ServerUnreachableError, SessionChangedError, UnexplainedRequestError } from '../../services/http.client';
import { fetchPublicJson, sendPublicJson } from '../../services/publicApi';
import { setLocale } from '../../utilities/i18n';

const PATH = '/api/public/programs/lake/bookings';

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

    it.each([
        ['nothing', () => new Response('<html>', { status: 500 })],
        ['an empty sentence', () => Response.json({ message: '' }, { status: 500 })],
    ])('leave the sentence to the page when the server gives %s', async (_case, answer) => {
        vi.stubGlobal('fetch', vi.fn(async () => answer()));

        for (const request of [fetchPublicJson(PATH), sendPublicJson('POST', PATH)]) {
            await expect(request).rejects.toBeInstanceOf(UnexplainedRequestError);
            await expect(request).rejects.toMatchObject({ status: 500 });
        }
    });

    it('give the first field that the server refuses, and all of them for the form', async () => {
        const errors = { contact_email: ['Too many bookings.'], country: ['Unknown country.'] };
        const payload = { message: 'Too many bookings. (and 1 more error)', errors };
        vi.stubGlobal('fetch', vi.fn(async () => Response.json(payload, { status: 422 })));

        await expect(sendPublicJson('POST', PATH)).rejects.toMatchObject({
            status: 422,
            message: 'Too many bookings.',
            fieldErrors: errors,
        });
    });

    it('do not take the login page of a Wi-Fi for an answer of the server', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Sign in</html>')));

        await expect(fetchPublicJson(PATH)).rejects.toBeInstanceOf(ServerUnreachableError);
        await expect(sendPublicJson('DELETE', PATH)).rejects.toBeInstanceOf(ServerUnreachableError);
    });

    it('are dropped when the session changes: a page asks again, and a change is left to the guest', async () => {
        const answers: Record<string, unknown>[] = [];
        vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: RequestInit) =>
            new Promise((resolve, reject) => {
                signal?.addEventListener('abort', () => reject(signal.reason as Error));
                answers.push({ answer: () => resolve(Response.json({ data: 'the trips' })) });
            })));
        const page = fetchPublicJson(PATH);
        const change = sendPublicJson('POST', PATH);

        dropRequestsOfEndedSession();
        await expect(change).rejects.toBeInstanceOf(SessionChangedError);
        await vi.waitFor(() => expect(answers).toHaveLength(3));
        (answers[2].answer as () => void)();

        await expect(page).resolves.toEqual({ data: 'the trips' });
    });

    it('accept a change that the server answers without a text', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));

        await expect(sendPublicJson('DELETE', PATH)).resolves.toEqual({});
    });
});
