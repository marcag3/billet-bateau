import type { FormContext, GenericObject, Path } from 'vee-validate';
import type { MaybeRefOrGetter } from 'vue';

/**
 * Bind vee-validate `defineField` to Quasar input props (`error`, `errorMessage`).
 * The error shows once the focus has left the field. In a test, call `focus()` and `blur()` on the input
 * element, then wait: Quasar ignores a `blur` event on its own, and reports the real one a tick later.
 */
export function createQuasarFieldBinder<
    TValues extends GenericObject = GenericObject,
    TOutput extends GenericObject = TValues,
>(defineField: FormContext<TValues, TOutput>['defineField']) {
    return function quasarField<TPath extends Path<TValues>>(path: MaybeRefOrGetter<TPath>) {
        return defineField(path, (state) => ({
            props: {
                error: state.touched && state.errors.length > 0,
                errorMessage: state.errors[0] ?? '',
            },
        }));
    };
}
