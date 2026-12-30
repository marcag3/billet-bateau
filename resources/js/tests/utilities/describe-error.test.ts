import * as Sentry from '@sentry/vue';
import { SchemaValidationError } from '@tanstack/db';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { completeSetup, login, requestPasswordReset, resetPassword } from '../../models/auth.api';
import { changePassword, confirmEmailChange, updateProfile } from '../../models/profile.api';
import { fetchProgramInvitation, sendProgramAdminInvitation } from '../../models/programs/program-invitations.api';
import {
    fetchProgramMembership,
    removeProgramMember,
    revokeProgramInvitation,
    transferProgramOwnership,
} from '../../models/programs/program-membership.api';
import { failedLists } from '../../powersync/failed-lists';
import { LocalDataNotReadyError } from '../../powersync/local-writes';
import { JsonRequestError, ServerUnreachableError } from '../../services/http.client';
import { fetchPublicJson, postPublicJson } from '../../services/publicApi';
import { describeError } from '../../utilities/describe-error';
import { i18n } from '../../utilities/i18n';
import { uploadImageViaPresignedPut } from '../../utilities/image-uploader';
import { UserFacingError } from '../../utilities/user-facing-error';

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }));

const GENERIC = 'It failed.';
const OUT_OF_REACH = 'The server is out of reach. Try again once the network is back.';

const newPassword = { password: 'b', passwordConfirmation: 'b' };

const requests: [string, () => Promise<unknown>][] = [
    ['install the app', () => completeSetup({ organizationName: 'Port', email: 'a@example.com', ...newPassword })],
    ['sign in', () => login({ email: 'a@example.com', password: 'secret' })],
    ['ask for a password link', () => requestPasswordReset({ email: 'a@example.com' })],
    ['reset the password', () => resetPassword({ token: 'token', email: 'a@example.com', ...newPassword })],
    ['save the profile', () => updateProfile({ name: 'Marie', email: 'a@example.com' })],
    ['change the password', () => changePassword({ currentPassword: 'a', ...newPassword })],
    ['confirm the new address', () => confirmEmailChange('token')],
    ['invite someone', () => sendProgramAdminInvitation('program', 'a@example.com')],
    ['read an invitation', () => fetchProgramInvitation('token')],
    ['read the members', () => fetchProgramMembership('program')],
    ['remove a member', () => removeProgramMember('program', 'user')],
    ['revoke an invitation', () => revokeProgramInvitation('program', 'invitation')],
    ['give the program to someone', () => transferProgramOwnership('program', 'user')],
    ['read a public page', () => fetchPublicJson('/api/public/programs')],
    ['book', () => postPublicJson('/api/public/programs/lake/bookings', {})],
    ['send an image', () => uploadImageViaPresignedPut(new File(['x'], 'a.png'), '/api/presign')],
];

/** The cookie request works, so that the failure comes from the request itself. */
function serverAnswers(answer: () => Promise<Response>): void {
    vi.stubGlobal(
        'fetch',
        vi.fn((url: string) =>
            String(url).includes('csrf-cookie') ? Promise.resolve(new Response(null, { status: 204 })) : answer(),
        ),
    );
}

async function describeFailureOf(request: () => Promise<unknown>): Promise<string> {
    return describeError(await request().catch((error: unknown) => error), GENERIC);
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.mocked(Sentry.captureException).mockClear();
    i18n.global.locale.value = 'en';
});

describe('describeError', () => {
    it.each(requests)('says that the server is out of reach: %s', async (_name, request) => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
        expect(await describeFailureOf(request)).toBe(OUT_OF_REACH);

        serverAnswers(() => Promise.reject(new TypeError('Load failed')));
        expect(await describeFailureOf(request)).toBe(OUT_OF_REACH);
    });

    it.each(requests)('does not take the login page of a Wi-Fi for a success: %s', async (_name, request) => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Sign in to the Wi-Fi</html>')));

        expect(await describeFailureOf(request)).toBe(OUT_OF_REACH);
    });

    it.each([
        ['sign in', () => login({ email: 'a@example.com', password: 'secret' })],
        ['ask for a password link', () => requestPasswordReset({ email: 'a@example.com' })],
        ['read an invitation', () => fetchProgramInvitation('token')],
        ['read the members', () => fetchProgramMembership('program')],
    ])('does not take the JSON of something else for a success: %s', async (_name, request) => {
        serverAnswers(async () => Response.json({ success: true }));

        expect(await describeFailureOf(request)).toBe(OUT_OF_REACH);
    });

    it.each(requests)('leaves its sentence to the page when only the web server refuses: %s', async (_name, request) => {
        serverAnswers(async () => new Response('<html>', { status: 413 }));

        expect(await describeFailureOf(request)).toBe(GENERIC);
    });

    it.each(requests)('does not blame the network when the server fails: %s', async (_name, request) => {
        serverAnswers(async () => Response.json({ message: 'Server Error' }, { status: 500 }));

        const description = await describeFailureOf(request);

        expect(description).not.toBe(OUT_OF_REACH);
        expect(description).not.toContain('Server Error');
        expect(description).not.toContain('500');
    });

    it('keeps what the server says about the request', async () => {
        serverAnswers(async () => Response.json({ message: 'Already invited.' }, { status: 422 }));

        expect(await describeFailureOf(() => sendProgramAdminInvitation('program', 'a@example.com'))).toBe(
            'Already invited.',
        );
        expect(describeError(new JsonRequestError('Too many attempts.', 429), GENERIC)).toBe('Too many attempts.');
    });

    it('speaks the language of the app', async () => {
        i18n.global.locale.value = 'fr';
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

        expect(await describeFailureOf(requests[0]![1])).toBe(
            "Le serveur est hors d'atteinte. Réessayez quand le réseau sera revenu.",
        );
    });

    it.each<[string, unknown]>([
        ['a library', new Error('TanStack DB error 16')],
        [
            'the schema of a table',
            new SchemaValidationError('update', [{ message: 'Invalid input: expected string', path: ['name'] }]),
        ],
        ['the browser', new DOMException('The operation was aborted.', 'AbortError')],
        ['a bug', new TypeError('x is undefined')],
        ['something that is not an error', 'locked'],
        ['a rejection without a reason', undefined],
    ])('replaces the text of %s, and keeps it for the diagnosis', (_name, error) => {
        expect(describeError(error, GENERIC)).toBe(GENERIC);

        expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([[error]]);
        expect(console.error).toHaveBeenCalledExactlyOnceWith(expect.any(String), error);
    });

    it.each([
        ['nothing when the network explains it', () => Promise.reject(new TypeError('Failed to fetch')), 0],
        ['it once when the server answers', async () => new Response('<html>', { headers: { 'X-App-Page': 'staff' } }), 1],
    ])('reports of a page whose script is missing %s', async (_what, answer, times) => {
        vi.stubGlobal('fetch', vi.fn(answer));
        const error = new TypeError('Failed to fetch dynamically imported module: https://app.test/build/assets/Page-abc.js');

        expect(describeError(error, GENERIC)).toBe(GENERIC);
        expect(describeError(error, GENERIC)).toBe(GENERIC);
        await flushPromises();

        expect(Sentry.captureException).toHaveBeenCalledTimes(times);
    });

    it('replaces an answer of the server without a sentence, and keeps it for the diagnosis', async () => {
        const sendImage = requests.at(-1)![1];
        serverAnswers(async () => Response.json({ data: {} }));
        expect(await describeFailureOf(sendImage)).toBe(GENERIC);

        // A refusal of the web server in front of the app.
        serverAnswers(async () => new Response('<html>', { status: 413 }));
        expect(await describeFailureOf(sendImage)).toBe(GENERIC);

        expect(Sentry.captureException).toHaveBeenCalledTimes(2);
    });

    it('reports an error once, even when a field and a notice both show it', () => {
        const error = new Error('No canvas.');

        describeError(error, GENERIC);
        describeError(error, 'Another sentence.');

        expect(Sentry.captureException).toHaveBeenCalledOnce();
        expect(console.error).toHaveBeenCalledOnce();
    });

    it('shows what the app words for people, and does not report it', () => {
        const full = new UserFacingError('The trip is full.');

        expect(describeError(full, GENERIC)).toBe('The trip is full.');
        expect(describeError(new LocalDataNotReadyError(), GENERIC)).toBe(
            'The data on this device is not ready. Try again in a moment.',
        );
        failedLists.value = new Set(['voyage_boat']);
        expect(describeError(new LocalDataNotReadyError(), GENERIC)).toBe(
            'Some data on this device could not load. Reload the app, then try again.',
        );
        failedLists.value = new Set();
        expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('reports once why the storage refused an image, under the same sentence', async () => {
        const storage = 'https://storage.test/uploads/a.png?X-Amz-Signature=abc';
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => {
                if (url === storage) {
                    return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 });
                }
                return Response.json({ data: { url: storage, headers: {}, object_key: 'uploads/a.png' } });
            }),
        );
        const refusal = await requests.at(-1)![1]().catch((error: unknown) => error);

        // The field, then the notice of the form.
        expect(describeError(refusal, GENERIC)).toBe('The image could not be sent. Try again.');
        expect(describeError(refusal, 'Another sentence.')).toBe('The image could not be sent. Try again.');

        const reason = new Error('The storage refused the image: HTTP 403 AccessDenied');
        expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([[reason]]);
        expect(console.error).toHaveBeenCalledExactlyOnceWith(expect.any(String), reason);
    });

    it.each([
        ['a missing network', new ServerUnreachableError('/api/presign')],
        ['a gateway without its server', new JsonRequestError('Bad gateway', 502)],
        ['a refusal worded by the server', new JsonRequestError('Already invited.', 422)],
        ['a sentence of the app', new UserFacingError('The trip is full.')],
    ])('does not report a sentence whose cause is %s', (_name, cause) => {
        expect(describeError(new UserFacingError('Not sent.', { cause }), GENERIC)).toBe('Not sent.');

        expect(Sentry.captureException).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });

    it('does not report again a cause that was described before its sentence', () => {
        const cause = new Error('disk full');
        describeError(cause, '');

        describeError(new UserFacingError('Sold, but not on board.', { cause }), GENERIC);

        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    it('does not report a refusal, a missing network or a sentence without an error', async () => {
        describeError(new JsonRequestError('Already invited.', 422), GENERIC);
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
        await describeFailureOf(requests[0]![1]);

        expect(describeError(null, GENERIC)).toBe(GENERIC);
        expect(Sentry.captureException).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });
});
