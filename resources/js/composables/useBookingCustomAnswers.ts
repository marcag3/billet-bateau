import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { cleanText } from '../utilities/clean-text';
import {
    customAnswersFromFieldMap,
    validateBookingCustomAnswers,
} from '../utilities/program-booking-questions';

/**
 * Answers to the booking questions of a program, for a form where staff add or change a booking.
 *
 * @param savedAnswers Answers that the booking already has, by question.
 */
export function useBookingCustomAnswers(
    bookingQuestions: MaybeRefOrGetter<string[]>,
    savedAnswers: MaybeRefOrGetter<Record<string, string>> = {},
) {
    const { t } = useI18n();

    const customAnswers = ref<string[]>([]);

    const answerValidation = computed(() =>
        validateBookingCustomAnswers({
            questions: toValue(bookingQuestions),
            answers: customAnswers.value,
            t,
        }),
    );

    const hasChangedAnswers = computed(() =>
        customAnswersFromFieldMap(toValue(bookingQuestions), toValue(savedAnswers)).some(
            (savedAnswer, index) => savedAnswer !== cleanText(customAnswers.value[index] ?? ''),
        ),
    );

    function resetCustomAnswers(): void {
        customAnswers.value = customAnswersFromFieldMap(toValue(bookingQuestions), toValue(savedAnswers));
    }

    /** A sync may give new questions or answers at any time: what was typed stays with its question. */
    watch(
        [() => toValue(bookingQuestions), () => toValue(savedAnswers)],
        ([questions, saved], [previousQuestions = [], previousSaved = {}]) => {
            const answers = customAnswers.value;
            customAnswers.value = customAnswersFromFieldMap(questions, saved).map((savedAnswer, index) => {
                const question = questions[index];
                const answer = answers[previousQuestions.indexOf(question)] ?? '';
                return cleanText(answer) === (previousSaved[question] ?? '') ? savedAnswer : answer;
            });
        },
        { immediate: true },
    );

    return { customAnswers, answerValidation, hasChangedAnswers, resetCustomAnswers };
}
