import { isServerUnreachable, JsonRequestError, UnexplainedRequestError } from '../services/http.client';
import { translate } from './i18n';
import { TechnicalError } from './technical-error';

/**
 * The sentence to show for a failure. The text of the error itself is worded for people, except when the network
 * is missing, when the server crashed or said nothing, and for a `TechnicalError`.
 *
 * @param error
 * @param generic says what failed, when the error itself does not
 */
export function describeError(error: unknown, generic: string): string {
    if (isServerUnreachable(error)) {
        return translate('connection.serverUnreachable');
    }

    if (error instanceof JsonRequestError && error.status >= 500) {
        return generic;
    }

    if (error instanceof TechnicalError || error instanceof UnexplainedRequestError) {
        return generic;
    }

    return error instanceof Error ? error.message : generic;
}
