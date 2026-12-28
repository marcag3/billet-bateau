<?php

namespace App\Support;

use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * The questions that a program asks with each booking.
 */
final class BookingQuestions
{
    /** Same limit as `MAX_BOOKING_QUESTIONS` in `program-booking-questions.ts`. */
    public const int MAX_COUNT = 20;

    /** In characters. Same limit as `MAX_BOOKING_QUESTION_LENGTH` in `program-booking-questions.ts`. */
    public const int MAX_LENGTH = 255;

    /**
     * The questions as they are asked: cleaned, without empty ones or repeats.
     *
     * @param  array<array-key, mixed>|null  $questions
     * @return list<string>
     */
    public static function list(?array $questions): array
    {
        return array_values(collect($questions)
            ->map(static fn (mixed $question): string => CleanText::clean((string) $question))
            ->filter(static fn (string $question): bool => $question !== '')
            ->unique()
            ->all());
    }

    /**
     * Answers by question, as {@see self::list()} gives the questions.
     *
     * @param  array<array-key, mixed>|null  $answers
     * @return array<string, mixed>
     */
    public static function answers(?array $answers): array
    {
        return collect($answers)
            ->mapWithKeys(static fn (mixed $answer, int|string $question): array => [CleanText::clean((string) $question) => $answer])
            ->all();
    }

    /**
     * Questions left as they were saved are accepted: they may be older than the limits.
     *
     * @param  list<string>  $questions  From {@see self::list()}.
     * @param  list<string>  $savedQuestions
     *
     * @throws ValidationException
     */
    public static function ensureWithinLimits(array $questions, array $savedQuestions): void
    {
        if ($questions === $savedQuestions) {
            return;
        }

        $reasons = [];

        if (count($questions) > self::MAX_COUNT) {
            $reasons[] = __('A program can have at most :max booking questions, and this one would have :count.', [
                'max' => self::MAX_COUNT,
                'count' => count($questions),
            ]);
        }

        foreach ($questions as $question) {
            if (mb_strlen($question) > self::MAX_LENGTH) {
                $reasons[] = __('The question “:question” is too long: :count characters, and the maximum is :max.', [
                    'question' => Str::limit($question, 40, '…'),
                    'count' => mb_strlen($question),
                    'max' => self::MAX_LENGTH,
                ]);
            }
        }

        if ($reasons !== []) {
            throw ValidationException::withMessages(['data.booking_questions' => $reasons]);
        }
    }
}
