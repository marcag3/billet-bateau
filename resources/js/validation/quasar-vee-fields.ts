import type { FormContext, GenericObject, Path } from 'vee-validate';
import { ref, toValue, type MaybeRefOrGetter, type Ref } from 'vue';

/**
 * What the server refused, by field. The error shows while the field holds that value: `setErrors()` of vee-validate
 * would lose it as soon as the form is checked again, when another field or the language changes.
 */
export type RefusedFields = Record<string, { value: unknown; message: string }>;

/** What the server said of this value, when it refused it. */
export function refusalOf(refusedFields: RefusedFields, field: string, value: unknown): string | undefined {
    const refused = refusedFields[field];

    return refused?.value === value ? refused?.message : undefined;
}

/**
 * Bind vee-validate `defineField` to Quasar input props (`error`, `errorMessage`).
 * The error shows once the focus has left the field. In a test, call `focus()` and `blur()` on the input
 * element, then wait: Quasar ignores a `blur` event on its own, and reports the real one a tick later.
 */
export function createQuasarFieldBinder<
    TValues extends GenericObject = GenericObject,
    TOutput extends GenericObject = TValues,
>(defineField: FormContext<TValues, TOutput>['defineField'], refusedFields: Ref<RefusedFields> = ref({})) {
    return function quasarField<TPath extends Path<TValues>>(path: MaybeRefOrGetter<TPath>) {
        return defineField(path, (state) => {
            const refusal = refusalOf(refusedFields.value, toValue(path), state.value);

            return {
                props: {
                    error: (state.touched && state.errors.length > 0) || refusal !== undefined,
                    errorMessage: state.errors[0] ?? refusal ?? '',
                },
            };
        });
    };
}
