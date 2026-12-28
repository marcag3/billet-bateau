import {
    destroyInvitation,
    destroyMember,
    index,
    transferOwnership,
} from "../../actions/App/Http/Controllers/Api/ProgramMembershipController";
import {
    InterceptedAnswerError,
    requestJson,
    sendJson,
} from "../../services/http.client";

export type ProgramMember = {
    user_id: string;
    name: string;
    email: string;
    role: string;
};

export type ProgramPendingInvitation = {
    id: string;
    email: string;
    expires_at: string;
    created_at: string;
};

export type ProgramMembership = {
    members: ProgramMember[];
    pending_invitations: ProgramPendingInvitation[];
};

export async function fetchProgramMembership(
    programId: string,
): Promise<ProgramMembership> {
    const url = index.url(programId);
    const { data } = await requestJson(url);
    if (data == null) {
        throw new InterceptedAnswerError(url);
    }

    return data as ProgramMembership;
}

export async function removeProgramMember(
    programId: string,
    userId: string,
): Promise<void> {
    await sendJson("DELETE", destroyMember.url({ programId, userId }));
}

export async function revokeProgramInvitation(
    programId: string,
    invitationId: string,
): Promise<void> {
    await sendJson("DELETE", destroyInvitation.url({ programId, invitationId }));
}

export async function transferProgramOwnership(
    programId: string,
    userId: string,
): Promise<void> {
    await sendJson("POST", transferOwnership.url(programId), {
        user_id: userId,
    });
}
