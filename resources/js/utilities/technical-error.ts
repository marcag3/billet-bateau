/** Worded for us, in English: `describeError()` never shows its text. */
export class TechnicalError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'TechnicalError';
    }
}
