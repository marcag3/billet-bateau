import { store } from "../../actions/App/Http/Controllers/Api/ProgramInvitationController";
import {
    buildJsonHeaders,
    ensureCsrfCookie,
    fetchWith419Retry,
    getCsrfHeaders,
    JsonRequestError,
    parseJsonPayload,
} from "../../services/http.client";
import { i18n, translate } from "../../utilities/i18n";

export async function sendProgramAdminInvitation(
    programId: string,
    email: string,
): Promise<void> {
    await ensureCsrfCookie();

    const response = await fetchWith419Retry(store.url(programId), {
        method: "POST",
        headers: buildJsonHeaders(
            {
                "Content-Type": "application/json",
                Accept: "application/json",
                ...getCsrfHeaders(),
            },
            { includeRequestedWith: true },
        ),
        body: JSON.stringify({
            email,
            locale: i18n.global.locale.value,
        }),
    });

    const payload = await parseJsonPayload(response);

    if (!response.ok) {
        const errors = (payload as { errors?: Record<string, string[]> }).errors;
        const first =
            errors?.email?.[0] ??
            (payload as { message?: unknown }).message ??
            translate("programsInvite.acceptFailed");
        throw new JsonRequestError(String(first), response.status);
    }
}
