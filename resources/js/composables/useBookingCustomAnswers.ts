import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { validateBookingCustomAnswers } from '../utilities/program-booking-questions';

/** Answers to the booking questions of a program, for a form where staff add a booking. */
export function useBookingCustomAnswers(bookingQuestions: MaybeRefOrGetter<string[]>) {
    const { t } = useI18n();

    const customAnswers = ref<string[]>([]);

    const answerValidation = computed(() =>
        validateBookingCustomAnswers({
            questions: toValue(bookingQuestions),
            answers: customAnswers.value,
            t,
        }),
    );

    function resetCustomAnswers(): void {
        customAnswers.value = toValue(bookingQuestions).map(() => '');
    }

    /** A sync may give a new list at any time: the answers already typed stay with their question. */
    watch(
        () => toValue(bookingQuestions),
        (questions, previousQuestions = []) => {
            const answers = customAnswers.value;
            customAnswers.value = questions.map((question) => answers[previousQuestions.indexOf(question)] ?? '');
        },
        { immediate: true },
    );

    return { customAnswers, answerValidation, resetCustomAnswers };
}
