<?php

namespace Tests\Feature;

use Illuminate\Support\Arr;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Lang;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class TranslationFilesTest extends TestCase
{
    /** What translates the text given as its first parameter. */
    private const string TRANSLATORS = '__|trans|trans_choice|Lang::get|Lang::choice|@lang|@choice|literalLine|highlighted';

    /**
     * Calls whose text is not written in place, because it is checked elsewhere.
     *
     * @var list<string>
     */
    private const array KNOWN_VARIABLES = [
        // The texts given to these two methods are read where they are called.
        'app/Support/BookingMail.php: literalLine($key',
        'app/Support/BookingMailFormatter.php: __($key',
        // A key of Laravel, in `lang/fr/passwords.php`.
        'app/Http/Controllers/Auth/PasswordResetController.php: __($status',
    ];

    /**
     * A key is itself the text of one language, so the file of the other one must word it differently.
     * A text that is the same in both languages goes in both files.
     */
    public function test_every_literal_key_is_translated(): void
    {
        $french = File::json(lang_path('fr.json'));
        $english = File::json(lang_path('en.json'));

        $untranslated = array_filter($this->literalKeys(), fn (string $key): bool => ($french[$key] ?? $key) === $key
            && ($english[$key] ?? $key) === $key
            && ! isset($french[$key], $english[$key])
            // A key of a PHP file, such as `auth.failed`.
            && ! (Lang::hasForLocale($key, 'fr') && Lang::hasForLocale($key, 'en')));

        $this->assertSame([], array_values($untranslated));
    }

    /**
     * The test above reads only the texts written in the call itself.
     */
    public function test_no_other_text_is_translated_through_a_variable(): void
    {
        $calls = [];

        foreach ($this->translatorCalls() as ['file' => $file, 'text' => $text, 'call' => $call]) {
            if ($text === null) {
                $calls[] = "{$file}: {$call}";
            }
        }

        $this->assertEqualsCanonicalizing(
            self::KNOWN_VARIABLES,
            $calls,
            'Write each text whole in the call that translates it, one call for each side of a condition. For a method '
                .'that translates the text of its callers, add its name to TRANSLATORS and its own call to KNOWN_VARIABLES.',
        );
    }

    public function test_translations_keep_the_placeholders_of_their_key(): void
    {
        foreach (['fr', 'en'] as $locale) {
            foreach (File::json(lang_path("{$locale}.json")) as $key => $translation) {
                $this->assertSame($this->placeholders($key), $this->placeholders($translation), "{$locale}: {$key}");
            }
        }
    }

    /**
     * Without its French text, a new Laravel rule would answer in English.
     */
    #[TestWith(['auth'])]
    #[TestWith(['passwords'])]
    #[TestWith(['validation'])]
    public function test_every_laravel_message_has_a_french_text(string $file): void
    {
        $english = Arr::dot(Arr::except(Lang::getLoader()->load('en', $file), ['custom', 'attributes']));
        $french = Arr::dot(Arr::except(File::getRequire(lang_path("fr/{$file}.php")), ['custom', 'attributes']));

        $this->assertNotEmpty($english);
        $this->assertEqualsCanonicalizing(array_keys($english), array_keys($french));

        foreach ($english as $key => $text) {
            $this->assertSame(
                [],
                array_values(array_diff($this->placeholders($french[$key]), $this->placeholders($text))),
                "{$file}.{$key}",
            );
        }
    }

    /**
     * Without a name here, Laravel says that of the column: « The selected guide id is invalid. »
     */
    public function test_both_languages_name_the_same_fields(): void
    {
        $names = fn (string $locale): array => array_keys(File::getRequire(lang_path("{$locale}/validation.php"))['attributes']);

        $this->assertSame($names('fr'), $names('en'));
    }

    #[TestWith(['ulid', 'Le champ capacité doit être un identifiant valide.', 'The capacity field must be a valid identifier.'])]
    #[TestWith(['date_format:Y-m-d', 'Le champ capacité doit être une date valide.', 'The capacity field must be a valid date.'])]
    #[TestWith(['integer', 'Le champ capacité doit être un nombre entier.', 'The capacity field must be a whole number.'])]
    #[TestWith(['string', 'Le champ capacité doit être un texte.', 'The capacity field must be text.'])]
    #[TestWith(['array', 'Le champ capacité doit être une liste.', 'The capacity field must be a list.'])]
    public function test_a_refusal_names_neither_a_format_nor_a_type(string $rule, string $french, string $english): void
    {
        foreach (['fr' => $french, 'en' => $english] as $locale => $message) {
            app()->setLocale($locale);

            $this->assertSame([$message], Validator::make(['capacity' => 2.5], ['capacity' => $rule])->errors()->get('capacity'));
        }
    }

    /**
     * @return list<string>
     */
    private function literalKeys(): array
    {
        $keys = array_filter(array_column($this->translatorCalls(), 'text'), is_string(...));

        $this->assertNotEmpty($keys);

        return array_values(array_unique($keys));
    }

    /**
     * @return list<array{file: string, text: string|null, call: string}> The text is null when it is not written whole in the call.
     */
    private function translatorCalls(): array
    {
        $calls = [];
        // Neither the declaration of a method, nor `__()` in a comment, nor `__(...)`.
        $pattern = '/(?<!function |`)(?<!\w)(?:'.self::TRANSLATORS.')\((?!\.\.\.\))\s*(?:([\'"])((?:\\\\.|(?!\1).)+)\1\s*[,)]|[^\s,)]*)/s';

        foreach ([...File::allFiles(app_path()), ...File::allFiles(resource_path('views')), base_path('bootstrap/app.php')] as $file) {
            preg_match_all($pattern, File::get((string) $file), $matches, PREG_SET_ORDER | PREG_UNMATCHED_AS_NULL);

            foreach ($matches as $match) {
                $calls[] = [
                    'file' => Str::after((string) $file, base_path().'/'),
                    'text' => isset($match[2]) ? stripslashes($match[2]) : null,
                    'call' => $match[0],
                ];
            }
        }

        return $calls;
    }

    /**
     * @return list<string>
     */
    private function placeholders(string $text): array
    {
        preg_match_all('/:\w+/', $text, $matches);
        sort($matches[0]);

        return $matches[0];
    }
}
