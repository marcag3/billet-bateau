import { status as setupStatus, store as setupStore } from '../routes/setup';
import {
    reset as passwordReset,
    sendLink as passwordSendLink,
} from '../actions/App/Http/Controllers/Auth/PasswordResetController';
import { destroy as sessionDestroy, me as sessionMe, store as sessionStore } from '../actions/App/Http/Controllers/Auth/SessionController';
import {
    buildJsonHeaders,
    ensureCsrfCookie,
    fetchFromServer,
    getCsrfHeaders,
    InterceptedAnswerError,
    isSessionStatus,
    ownerHeaders,
    readServerAnswer,
    requestJson,
    sendJson,
} from '../services/http.client';
import { readUser, type AuthUser } from './profile.api';

export async function fetchSetupStatus({ signal }: { signal?: AbortSignal } = {}): Promise<boolean> {
    const payload = await requestJson(setupStatus.url(), { signal, headers: { 'Cache-Control': 'no-cache' } });

    return payload.install_required === true;
}

type Session = { isAuthenticated: true; user: AuthUser } | { isAuthenticated: false; user: null };

/**
 * Asks the server who is signed in. Rejects with an error of `isServerUnreachable()` when the server itself did not
 * answer: that says nothing about the session.
 */
export async function fetchCurrentSession({ signal }: { signal?: AbortSignal } = {}): Promise<Session> {
    const url = sessionMe.url();
    const response = await fetchFromServer(url, {
        signal,
        inSession: true,
        credentials: 'same-origin',
        headers: buildJsonHeaders({ 'Cache-Control': 'no-cache' }),
    });

    return isSessionStatus(response.status)
        ? { isAuthenticated: false, user: null }
        : { isAuthenticated: true, user: readUser(url, await readServerAnswer(url, response)) };
}

export async function login({
    email,
    password,
    remember = false,
}: {
    email: string;
    password: string;
    remember?: boolean;
}): Promise<AuthUser> {
    const url = sessionStore.url();

    return readUser(url, await sendJson('POST', url, { email, password, remember }));
}

export async function completeSetup({
    organizationName,
    email,
    password,
    passwordConfirmation,
}: {
    organizationName: string;
    email: string;
    password: string;
    passwordConfirmation: string;
}): Promise<void> {
    await sendJson('POST', setupStore.url(), {
        organization_name: organizationName,
        email,
        password,
        password_confirmation: passwordConfirmation,
    });
}

/**
 * Resolves once the server has no session left for this device. Rejects with an error of `isServerUnreachable()` when
 * the server did not answer: it may still have closed the session. The server refuses to close the one of someone else.
 */
export async function logout({ signal }: { signal?: AbortSignal } = {}): Promise<void> {
    const owner = ownerHeaders();
    await ensureCsrfCookie({ signal });

    const url = sessionDestroy.url();
    const response = await fetchFromServer(url, {
        signal,
        inSession: true,
        method: 'POST',
        credentials: 'same-origin',
        headers: buildJsonHeaders({ ...owner, ...getCsrfHeaders() }, { includeRequestedWith: true }),
    });

    const isSignedOut =
        response.status === 401 ||
        (response.status === 419 && !(await fetchCurrentSession({ signal })).isAuthenticated);

    if (!isSignedOut) {
        await readServerAnswer(url, response);
    }
}

/** Returns the sentence of the server. */
export async function requestPasswordReset({ email }: { email: string }): Promise<string> {
    const url = passwordSendLink.url();
    const { message } = await sendJson('POST', url, { email });

    if (typeof message !== 'string') {
        throw new InterceptedAnswerError(url);
    }

    return message;
}

export async function resetPassword({
    token,
    email,
    password,
    passwordConfirmation,
}: {
    token: string;
    email: string;
    password: string;
    passwordConfirmation: string;
}): Promise<void> {
    await sendJson('POST', passwordReset.url(), {
        token,
        email,
        password,
        password_confirmation: passwordConfirmation,
    });
}
