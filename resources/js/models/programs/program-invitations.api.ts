import { store } from "../../actions/App/Http/Controllers/Api/ProgramInvitationController";
import {
    accept as inviteAccept,
    show as invitePreview,
} from "../../actions/App/Http/Controllers/Auth/ProgramInvitationAcceptController";
import {
    InterceptedAnswerError,
    requestJson,
    sendJson,
} from "../../services/http.client";
import { i18n } from "../../utilities/i18n";

export async function sendProgramAdminInvitation(
    programId: string,
    email: string,
): Promise<void> {
    await sendJson("POST", store.url(programId), {
        email,
        locale: i18n.global.locale.value,
    });
}

export type ProgramInvitationPreview =
    | { valid: true; programName: string; email: string }
    | { valid: false; reason: string };

export async function fetchProgramInvitation(
    token: string,
): Promise<ProgramInvitationPreview> {
    const url = invitePreview.url(token);
    const { valid, reason, data } = (await requestJson(url, {
        headers: { "Cache-Control": "no-cache" },
    })) as {
        valid?: boolean;
        reason?: string;
        data?: { program_name?: string | null; email: string };
    };

    if (valid === false) {
        return { valid, reason: reason ?? "invalid" };
    }
    if (valid === undefined || data === undefined) {
        throw new InterceptedAnswerError(url);
    }

    return {
        valid,
        programName: data.program_name ?? "",
        email: data.email,
    };
}

export type InvitedAccount = {
    name: string;
    password: string;
    passwordConfirmation: string;
};

/** @param account the one to create, for a person who is not signed in */
export async function acceptProgramInvitation(
    token: string,
    account?: InvitedAccount,
): Promise<void> {
    await sendJson(
        "POST",
        inviteAccept.url(token),
        account && {
            name: account.name,
            password: account.password,
            password_confirmation: account.passwordConfirmation,
        },
    );
}
