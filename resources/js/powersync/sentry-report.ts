import * as Sentry from "@sentry/vue";
import { formatSyncErrorMessage } from "./sync-health";

const MAX_CAUSE_LENGTH = 200;

/** Sentry shows this name in its lists. Without an error of its own, it names the minified function that reported. */
class PowerSyncError extends Error {
    override name = "PowerSyncError";
}

/** Without what changes from one time to the next or says who it is about: the title and the group come from it. */
function describeCause(cause: unknown): string {
    const [firstLine = ""] = formatSyncErrorMessage(cause).trim().split("\n");

    return firstLine
        .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, "<address>")
        .replace(/[^\s"'<>@]+@[^\s"'<>]+/g, "<email>")
        .replace(/\b(?=[\w-]*\d)[\w-]{16,}/g, "<id>")
        .slice(0, MAX_CAUSE_LENGTH);
}

function readStack(cause: unknown): string | undefined {
    const stack = (cause as { stack?: unknown } | null | undefined)?.stack;

    return typeof stack === "string" ? stack : undefined;
}

/**
 * Reports to Sentry with a title that says what failed and why, grouped by it.
 *
 * @param failure what failed, always in the same words
 * @param cause also a plain object: an error of the worker loses its class on the way
 * @param extra
 */
export function reportPowerSyncError(
    failure: string,
    cause: unknown,
    extra: Record<string, unknown> = {},
): void {
    const title = [failure, describeCause(cause)]
        .filter((part) => part.length > 0)
        .join(": ");
    const error = new PowerSyncError(title);
    error.stack = readStack(cause) ?? error.stack;

    Sentry.captureException(error, {
        level: "error",
        fingerprint: ["PowerSyncError", title],
        extra,
    });
}
