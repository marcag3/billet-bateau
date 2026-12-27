import { afterEach, describe, expect, it, vi } from 'vitest';
import { login } from '../../models/auth.api';
import { changePassword, updateProfile } from '../../models/profile.api';
import { sendProgramAdminInvitation } from '../../models/programs/program-invitations.api';
import { fetchProgramMembership } from '../../models/programs/program-membership.api';
import { JsonRequestError } from '../../services/http.client';
import { describeError } from '../../utilities/describe-error';
import { i18n } from '../../utilities/i18n';
import { uploadImageViaPresignedPut } from '../../utilities/image-uploader';
import { TechnicalError } from '../../utilities/technical-error';

const GENERIC = 'It failed.';
const OUT_OF_REACH = 'The server is out of reach. Try again once the network is back.';

const requests: [string, () => Promise<unknown>][] = [
    ['sign in', () => login({ email: 'a@example.com', password: 'secret' })],
    ['save the profile', () => updateProfile({ name: 'Marie', email: 'a@example.com' })],
    ['change the password', () => changePassword({ currentPassword: 'a', password: 'b', passwordConfirmation: 'b' })],
    ['invite someone', () => sendProgramAdminInvitation('program', 'a@example.com')],
    ['read the members', () => fetchProgramMembership('program')],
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

afterEach(() => {
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'en';
});

describe('describeError', () => {
    it.each(requests)('says that the server is out of reach: %s', async (_name, request) => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
        expect(await describeFailureOf(request)).toBe(OUT_OF_REACH);

        serverAnswers(() => Promise.reject(new TypeError('Load failed')));
        expect(await describeFailureOf(request)).toBe(OUT_OF_REACH);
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

    it('never shows an error worded for us', async () => {
        expect(describeError(new TechnicalError('No canvas.'), GENERIC)).toBe(GENERIC);

        const sendImage = requests.at(-1)![1];
        serverAnswers(async () => Response.json({ data: {} }));
        expect(await describeFailureOf(sendImage)).toBe(GENERIC);

        // A refusal of the web server in front of the app, without a sentence.
        serverAnswers(async () => new Response('<html>', { status: 413 }));
        expect(await describeFailureOf(sendImage)).toBe(GENERIC);
    });

    it('uses the sentence of the caller for an unknown failure', () => {
        expect(describeError('?', GENERIC)).toBe(GENERIC);
    });
});
