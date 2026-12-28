import { translate } from '../utilities/i18n';
import { UserFacingError } from '../utilities/user-facing-error';
import { csrfCookie } from '../routes/sanctum';
import { status as setupStatus, store as setupStore } from '../routes/setup';
import {
    reset as passwordReset,
    sendLink as passwordSendLink,
} from '../actions/App/Http/Controllers/Auth/PasswordResetController';
import { destroy as sessionDestroy, me as sessionMe, store as sessionStore } from '../actions/App/Http/Controllers/Auth/SessionController';
import {
    buildJsonHeaders,
    fetchFromServer,
    getCsrfHeaders,
    isGatewayError,
    isServerUnreachable,
    isSessionStatus,
    readServerAnswer,
    requestJson,
    sendJson,
    ServerUnreachableError,
} from '../services/http.client';
import { readUser, type AuthUser } from './profile.api';

export async function fetchSetupStatus({ signal }: { signal?: AbortSignal } = {}): Promise<boolean> {
    const payload = await requestJson(setupStatus.url(), { signal, headers: { 'Cache-Control': 'no-cache' } });

    return payload.install_required === true;
}

type Session = { isAuthenticated: true; user: AuthUser } | { isAuthenticated: false; user: null };

/**
 * Asks the server who is signed in. Rejects with a `ServerUnreachableError` when the server itself
 * did not answer: that says nothing about the session.
 */
export async function fetchCurrentSession({ signal }: { signal?: AbortSignal } = {}): Promise<Session> {
    const url = sessionMe.url();
    const response = await fetchFromServer(url, {
        signal,
        credentials: 'same-origin',
        headers: buildJsonHeaders({ 'Cache-Control': 'no-cache' }),
    });

    if (isSessionStatus(response.status)) {
        return { isAuthenticated: false, user: null };
    }

    try {
        return { isAuthenticated: true, user: readUser(url, await readServerAnswer(url, response)) };
    } catch (error) {
        throw isServerUnreachable(error) ? new ServerUnreachableError(url, { cause: error }) : error;
    }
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

/** Rejects with a `ServerUnreachableError` when the server itself did not answer. */
async function fetchPastGateway(url: string, init: RequestInit): Promise<Response> {
    const response = await fetchFromServer(url, init);

    if (isGatewayError(response)) {
        throw new ServerUnreachableError(url);
    }

    return response;
}

/**
 * Resolves once the server has no session left for this device. Rejects with a `ServerUnreachableError`
 * when the server did not answer: it may still have closed the session.
 */
export async function logout({ signal }: { signal?: AbortSignal } = {}) {
    const csrfResponse = await fetchPastGateway(csrfCookie.url(), {
        signal,
        method: 'GET',
        credentials: 'same-origin',
        headers: buildJsonHeaders({}, { includeRequestedWith: true }),
    });

    if (!csrfResponse.ok) {
        throw new UserFacingError(translate('auth.unableInitCsrf'));
    }

    const response = await fetchPastGateway(sessionDestroy.url(), {
        signal,
        method: 'POST',
        credentials: 'same-origin',
        headers: buildJsonHeaders(getCsrfHeaders(), { includeRequestedWith: true }),
    });

    if (response.status === 204 || response.status === 401) {
        return;
    }

    if (response.ok) {
        // The login page of a Wi-Fi network answers 200 to everything.
        throw new ServerUnreachableError(sessionDestroy.url());
    }

    if (response.status === 419 && !(await fetchCurrentSession({ signal })).isAuthenticated) {
        return;
    }

    throw new Error(`Sign-out failed with ${response.status}`);
}

/** Returns the sentence of the server. */
export async function requestPasswordReset({ email }: { email: string }): Promise<string> {
    const { message } = await sendJson('POST', passwordSendLink.url(), { email });

    return String(message ?? translate('auth.forgotPassword.success'));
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
