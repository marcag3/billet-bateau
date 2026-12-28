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
    ensureCsrfCookie,
    fetchFromServer,
    fetchWith419Retry,
    getCsrfHeaders,
    isGatewayError,
    isSessionStatus,
    JsonRequestError,
    parseJsonPayload,
    ServerUnreachableError,
} from '../services/http.client';

type LaravelErrorPayload = {
    message?: string;
    errors?: Record<string, string[] | undefined>;
};

export async function fetchSetupStatus({ signal }: { signal?: AbortSignal } = {}) {
    const response = await fetchFromServer(setupStatus.url(), {
        signal,
        method: 'GET',
        credentials: 'same-origin',
        headers: buildJsonHeaders(
            {
                'Cache-Control': 'no-cache',
            },
            { includeRequestedWith: true },
        ),
    });

    if (!response.ok) {
        throw new UserFacingError(translate('auth.unableSetupStatus'));
    }

    const payload = await parseJsonPayload(response);
    return payload?.install_required === true;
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
 * Asks the server who is signed in. Rejects with a `ServerUnreachableError` when the server itself
 * did not answer: that says nothing about the session.
 */
export async function fetchCurrentSession({ signal }: { signal?: AbortSignal } = {}) {
    const response = await fetchPastGateway(sessionMe.url(), {
        signal,
        method: 'GET',
        credentials: 'same-origin',
        headers: buildJsonHeaders(
            {
                'Cache-Control': 'no-cache',
            },
            { includeRequestedWith: true },
        ),
    });

    if (isSessionStatus(response.status)) {
        return {
            isAuthenticated: false,
            user: null,
        };
    }

    if (!response.ok) {
        throw new UserFacingError(translate('auth.unableVerifySession'));
    }

    const { user } = (await parseJsonPayload(response)) as { user?: { id?: string | number } };
    if (user?.id == null) {
        throw new ServerUnreachableError(sessionMe.url());
    }

    return {
        isAuthenticated: true,
        user,
    };
}

export async function login({
    email,
    password,
    remember = false,
}) {
    await ensureCsrfCookie();

    const response = await fetchWith419Retry(sessionStore.url(), {
        method: 'POST',
        headers: buildJsonHeaders(
            {
                'Content-Type': 'application/json',
                ...getCsrfHeaders(),
            },
            { includeRequestedWith: true },
        ),
        body: JSON.stringify({
            email,
            password,
            remember,
        }),
    });

    const payload = await parseJsonPayload(response);

    if (!response.ok) {
        const p = payload as LaravelErrorPayload;
        const message = p.message ?? p.errors?.email?.[0] ?? translate('auth.unableSignInCreds');
        throw new JsonRequestError(message, response.status);
    }

    return (payload as { user?: unknown }).user ?? null;
}

export async function completeSetup({
    organizationName,
    email,
    password,
    passwordConfirmation,
}) {
    await ensureCsrfCookie();

    const response = await fetchWith419Retry(setupStore.url(), {
        method: 'POST',
        headers: buildJsonHeaders(
            {
                'Content-Type': 'application/json',
                ...getCsrfHeaders(),
            },
            { includeRequestedWith: true },
        ),
        body: JSON.stringify({
            organization_name: organizationName,
            email,
            password,
            password_confirmation: passwordConfirmation,
        }),
    });

    const payload = await parseJsonPayload(response);

    if (!response.ok) {
        const p = payload as LaravelErrorPayload;
        const message =
            p.message ??
            p.errors?.organization_name?.[0] ??
            p.errors?.email?.[0] ??
            p.errors?.password?.[0] ??
            translate('auth.unableCompleteSetup');
        throw new JsonRequestError(message, response.status);
    }

    return (payload as { user?: unknown }).user ?? null;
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

export async function requestPasswordReset({ email }) {
    await ensureCsrfCookie();

    const response = await fetchWith419Retry(passwordSendLink.url(), {
        method: 'POST',
        headers: buildJsonHeaders(
            {
                'Content-Type': 'application/json',
                ...getCsrfHeaders(),
            },
            { includeRequestedWith: true },
        ),
        body: JSON.stringify({ email }),
    });

    const payload = await parseJsonPayload(response);

    if (!response.ok) {
        const p = payload as LaravelErrorPayload;
        const message = p.message ?? p.errors?.email?.[0] ?? translate('auth.forgotPassword.unableSend');
        throw new JsonRequestError(message, response.status);
    }

    return (payload as { message?: string }).message ?? translate('auth.forgotPassword.success');
}

export async function resetPassword({
    token,
    email,
    password,
    passwordConfirmation,
}) {
    await ensureCsrfCookie();

    const response = await fetchWith419Retry(passwordReset.url(), {
        method: 'POST',
        headers: buildJsonHeaders(
            {
                'Content-Type': 'application/json',
                ...getCsrfHeaders(),
            },
            { includeRequestedWith: true },
        ),
        body: JSON.stringify({
            token,
            email,
            password,
            password_confirmation: passwordConfirmation,
        }),
    });

    const payload = await parseJsonPayload(response);

    if (!response.ok) {
        const p = payload as LaravelErrorPayload;
        const message =
            p.message ??
            p.errors?.email?.[0] ??
            p.errors?.password?.[0] ??
            translate('auth.resetPassword.unableReset');
        throw new JsonRequestError(message, response.status);
    }

    return (payload as { message?: string }).message ?? translate('auth.resetPassword.success');
}
