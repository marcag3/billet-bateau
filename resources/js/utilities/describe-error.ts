import * as Sentry from '@sentry/vue';
import { reportMissingScript } from '../pwa/page-load';
import { isLazyChunkLoadError } from '../pwa/stale-chunks';
import { isServerUnreachable, JsonRequestError, SessionChangedError, UnexplainedRequestError } from '../services/http.client';
import { translate } from './i18n';
import { UserFacingError } from './user-facing-error';

/** A field and a notice may both show the same error, and a page draws it again. */
const reportedErrors = new WeakSet<object>();

/** Whether the app or the server wrote this text for people. */
function isWordedForPeople(error: unknown): error is Error {
    return (
        error instanceof UserFacingError ||
        (error instanceof JsonRequestError && !(error instanceof UnexplainedRequestError) && error.status < 500)
    );
}

/** Once per error, in the console and in Sentry. */
function reportHiddenError(error: unknown): void {
    if (typeof error === 'object' && error !== null) {
        if (reportedErrors.has(error)) {
            return;
        }
        reportedErrors.add(error);
    }

    console.error('People read a general sentence in place of this error:', error);
    if (isLazyChunkLoadError(error)) {
        void reportMissingScript(error);
    } else {
        Sentry.captureException(error);
    }
}

/**
 * The sentence to show for a failure: the text of the error when the app or the server worded it for people, else
 * the general one. The hidden text then goes to the console and to Sentry, like the cause of a `UserFacingError`.
 *
 * @param error null when nothing was thrown, and `generic` says it all
 * @param generic says what failed, when the error itself does not
 */
export function describeError(error: unknown, generic: string): string {
    if (error instanceof SessionChangedError) {
        return translate('auth.sessionChanged');
    }

    if (isServerUnreachable(error)) {
        return translate('connection.serverUnreachable');
    }

    if (isWordedForPeople(error)) {
        const { cause } = error;
        if (cause !== undefined && !isServerUnreachable(cause) && !isWordedForPeople(cause)) {
            reportHiddenError(cause);
        }

        return error.message;
    }

    if (error !== null) {
        reportHiddenError(error);
    }

    return generic;
}
