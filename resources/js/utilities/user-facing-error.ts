/**
 * Worded for people, in the language of the app: `describeError()` shows its text. It shows a general sentence in
 * place of any other error, so a plain `Error` is for us, in English. Give one as the `cause` to have it reported.
 */
export class UserFacingError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'UserFacingError';
    }
}

/** Another try would change nothing: the trip no longer takes this change, or nobody whom staff chose is left. */
export class NothingLeftToDoError extends UserFacingError {}
