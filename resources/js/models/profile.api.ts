import { confirm as emailChangeConfirm } from '../actions/App/Http/Controllers/Auth/EmailChangeController';
import {
    update as profileUpdate,
    updatePassword as profileUpdatePassword,
} from '../actions/App/Http/Controllers/Auth/ProfileController';
import { InterceptedAnswerError, sendJson } from '../services/http.client';

export type AuthUser = {
    id: string;
    name: string;
    email: string;
    /** The new address, until the link sent to it is used. */
    pending_email: string | null;
};

/** The account in an answer of the server, which always gives it: without one, something else answered in JSON. */
export function readUser(url: string, { user }: { user?: unknown }): AuthUser {
    if ((user as Partial<AuthUser> | null | undefined)?.id == null) {
        throw new InterceptedAnswerError(url);
    }

    return user as AuthUser;
}

export async function updateProfile({
    name,
    email,
    currentPassword,
}: {
    name: string;
    email: string;
    currentPassword?: string;
}): Promise<AuthUser> {
    const url = profileUpdate.url();

    return readUser(url, await sendJson('PUT', url, { name, email, current_password: currentPassword ?? null }));
}

/** Uses the link sent to the new address of the signed-in account. */
export async function confirmEmailChange(token: string): Promise<AuthUser> {
    const url = emailChangeConfirm.url();

    return readUser(url, await sendJson('POST', url, { token }));
}

export async function changePassword({
    currentPassword,
    password,
    passwordConfirmation,
}: {
    currentPassword: string;
    password: string;
    passwordConfirmation: string;
}): Promise<void> {
    await sendJson('PUT', profileUpdatePassword.url(), {
        current_password: currentPassword,
        password,
        password_confirmation: passwordConfirmation,
    });
}
