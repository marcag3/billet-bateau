import { computed, shallowRef, type WritableComputedRef } from 'vue';

/** Says it in the language that the app has now, such as `() => t('…')` or `() => describeError(error, t('…'))`. */
export type Sentence = () => string;

/**
 * What a page says until something else happens, such as an error. It keeps how to say it: a text would stay in the
 * language of that moment when people change it. Reads as a text, and `''` says nothing.
 */
export function useSentence(): WritableComputedRef<string, Sentence | ''> {
    const say = shallowRef<Sentence | ''>('');
    const text = computed(() => (say.value === '' ? '' : say.value()));

    return computed({
        get: () => text.value,
        set: (sentence) => {
            say.value = sentence;
            // Now, as `describeError()` also reports the error, and the page that would show it may be gone.
            void text.value;
        },
    });
}
