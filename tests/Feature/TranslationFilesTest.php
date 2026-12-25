<?php

namespace Tests\Feature;

use Illuminate\Support\Arr;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Lang;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class TranslationFilesTest extends TestCase
{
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
            && ! isset($french[$key], $english[$key]));

        $this->assertSame([], array_values($untranslated));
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
     * @return list<string>
     */
    private function literalKeys(): array
    {
        $keys = [];

        $files = [...File::allFiles(app_path()), ...File::allFiles(resource_path('views')), base_path('bootstrap/app.php')];

        foreach ($files as $file) {
            preg_match_all('/\b(?:__|literalLine)\(\s*([\'"])((?:\\\\.|(?!\1).)+)\1\s*[,)]/s', File::get((string) $file), $matches);
            array_push($keys, ...array_map(stripslashes(...), $matches[2]));
        }

        $this->assertNotEmpty($keys);

        return array_values(array_unique($keys));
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
