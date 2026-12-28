import type { InjectionKey, Ref } from 'vue';

/** What `AppForm` gives to its `AppSubmitButton`. */
export type FormSending = {
    isSending: Readonly<Ref<boolean>>;
    /** Checks the rules of the fields, then does this work as the form does its own `@submit`. */
    send: (work: () => unknown) => Promise<void>;
};

export const formSendingKey: InjectionKey<FormSending> = Symbol('form-sending');
