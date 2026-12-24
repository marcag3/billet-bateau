<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\File;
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
     * @return list<string>
     */
    private function literalKeys(): array
    {
        $keys = [];

        $files = [...File::allFiles(app_path()), ...File::allFiles(resource_path('views')), base_path('bootstrap/app.php')];

        foreach ($files as $file) {
            preg_match_all('/\b__\(\s*([\'"])((?:\\\\.|(?!\1).)+)\1\s*[,)]/s', File::get((string) $file), $matches);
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
