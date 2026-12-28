import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { customAnswersFromFieldMap, validateBookingCustomAnswers } from '../utilities/program-booking-questions';

/** Answers to the booking questions of a program, for a form where staff add or change a booking. */
export function useBookingCustomAnswers(bookingQuestions: MaybeRefOrGetter<string[]>) {
    const { t } = useI18n();

    /** By question: a sync may change the questions at any time, and what was typed stays with its own. */
    const answersByQuestion = ref<Record<string, string>>({});

    /** In the order of the questions. */
    const customAnswers = computed({
        get: () => customAnswersFromFieldMap(toValue(bookingQuestions), answersByQuestion.value),
        set: (answers) => {
            const typed = toValue(bookingQuestions).map((question, index) => [question, answers[index] ?? '']);
            answersByQuestion.value = { ...answersByQuestion.value, ...Object.fromEntries(typed) };
        },
    });

    const answerValidation = computed(() =>
        validateBookingCustomAnswers({
            questions: toValue(bookingQuestions),
            answers: customAnswers.value,
            t,
        }),
    );

    return { answersByQuestion, customAnswers, answerValidation };
}
