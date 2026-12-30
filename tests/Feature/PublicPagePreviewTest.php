<?php

namespace Tests\Feature;

use App\Models\Program;
use Dom\HTMLDocument;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * What a robot that runs no JavaScript reads in the public pages, to show a shared link.
 */
class PublicPagePreviewTest extends TestCase
{
    use RefreshDatabase;

    private const array GENERAL_PREVIEW = [
        'title' => 'Billet Bateau',
        'description' => 'Choisissez une sortie en bateau et réservez vos places en ligne.',
        'og:site_name' => 'Billet Bateau',
        'og:type' => 'website',
        'og:locale' => 'fr_CA',
        'og:title' => 'Billet Bateau',
        'og:description' => 'Choisissez une sortie en bateau et réservez vos places en ligne.',
        'og:image' => 'https://billets.example.com/images/sharing.png',
        'og:image:type' => 'image/png',
        'og:image:width' => '1200',
        'og:image:height' => '630',
        'og:image:alt' => 'Billet Bateau',
        'twitter:card' => 'summary_large_image',
    ];

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'app.name' => 'Billet Bateau',
            'app.url' => 'https://billets.example.com',
            'media.public_base_url' => 'https://media.example.com/app',
        ]);
    }

    public function test_published_program_shows_its_name_description_and_banner(): void
    {
        $this->publishedProgram([
            'banner_object_key' => 'uploads/01ARZ3NDEKTSV4RRFFQ69G5FAV.webp',
            'banner_mime_type' => 'image/webp',
        ]);

        $this->assertSame([
            'title' => 'Rabaska au coucher du soleil – Billet Bateau',
            'description' => 'Une heure sur le fleuve.',
            'og:site_name' => 'Billet Bateau',
            'og:type' => 'website',
            'og:locale' => 'fr_CA',
            'og:title' => 'Rabaska au coucher du soleil',
            'og:description' => 'Une heure sur le fleuve.',
            'og:url' => 'https://billets.example.com/programs/rabaska',
            'og:image' => 'https://media.example.com/app/uploads/01ARZ3NDEKTSV4RRFFQ69G5FAV.webp',
            'og:image:type' => 'image/webp',
            'og:image:alt' => 'Rabaska au coucher du soleil',
            'twitter:card' => 'summary_large_image',
        ], $this->preview('/programs/rabaska'));
    }

    public function test_program_without_a_banner_shows_the_general_image(): void
    {
        $this->publishedProgram();

        $preview = $this->preview('/programs/rabaska');

        $this->assertSame('https://billets.example.com/images/sharing.png', $preview['og:image']);
        $this->assertSame('Rabaska au coucher du soleil', $preview['og:title']);
    }

    public function test_long_description_is_cut_at_a_word_on_a_single_line(): void
    {
        $this->publishedProgram(['description' => "Départ du quai.\n\n  ".str_repeat('fleuve ', 60)]);

        $description = $this->preview('/programs/rabaska')['og:description'];

        $this->assertStringStartsWith('Départ du quai. fleuve fleuve', $description);
        $this->assertStringEndsWith('fleuve…', $description);
        $this->assertLessThanOrEqual(201, mb_strlen($description));
    }

    #[DataProvider('blankDescriptions')]
    public function test_program_without_a_description_shows_its_city_and_dates(?string $blank): void
    {
        $this->travelTo('2026-06-01 12:00:00');
        $this->publishedProgram([
            'description' => $blank,
            'city' => 'Québec',
            'start_date' => '2026-05-01',
            'end_date' => '2026-09-30',
        ]);

        $this->assertSame(
            'Sorties en bateau · Québec · Du 1er mai 2026 au 30 septembre 2026',
            $this->preview('/programs/rabaska')['og:description'],
        );
        $this->assertSame(
            'Boat tours · Québec · May 1, 2026 to September 30, 2026',
            $this->preview('/programs/rabaska', ['Accept-Language' => 'en'])['og:description'],
        );
    }

    /**
     * @return array<string, array{string|null}>
     */
    public static function blankDescriptions(): array
    {
        return ['none' => [null], 'only spaces' => [" \n "]];
    }

    public function test_text_of_the_staff_is_escaped_once(): void
    {
        $name = 'L\'été "doré" & </title><script>alert(1)</script> 🚤';
        $description = 'Déjà &amp; écrit <b>en gras</b>" onload="alert(2)';
        $this->publishedProgram(['name' => $name, 'description' => $description]);

        $html = (string) $this->get('/programs/rabaska')->assertOk()->getContent();
        $preview = $this->preview('/programs/rabaska');

        $this->assertStringNotContainsString('<script>alert(1)', $html);
        $this->assertStringNotContainsString('<b>', $html);
        $this->assertSame("{$name} – Billet Bateau", $preview['title']);
        $this->assertSame($name, $preview['og:title']);
        $this->assertSame($description, $preview['og:description']);
    }

    public function test_program_that_guests_cannot_open_answers_like_one_that_does_not_exist(): void
    {
        $this->publishedProgram(['slug' => 'inactive', 'is_active' => false]);
        $this->publishedProgram(['slug' => 'ended', 'start_date' => now()->subYear(), 'end_date' => now()->subWeek()]);

        foreach (['inactive', 'ended', 'absent'] as $slug) {
            $this->assertSame(self::GENERAL_PREVIEW, $this->preview("/programs/{$slug}"), $slug);
        }
    }

    public function test_home_page_shows_the_general_preview_and_its_address(): void
    {
        $preview = $this->preview('/?utm_source=infolettre');

        $this->assertSame('https://billets.example.com', $preview['og:url']);
        unset($preview['og:url']);
        $this->assertSame(self::GENERAL_PREVIEW, $preview);
        $this->assertSame(
            'Choose a boat tour and book your seats online.',
            $this->preview('/', ['Accept-Language' => 'en-CA'])['og:description'],
        );
    }

    public function test_a_missing_file_of_the_build_is_not_a_page(): void
    {
        $this->get('/build/assets/AppProfilePage-gone.js')->assertNotFound();
        $this->get('/builders')->assertOk();
    }

    public function test_general_image_exists_at_the_announced_size(): void
    {
        $size = getimagesize(public_path('images/sharing.png'));

        $this->assertIsArray($size);
        $this->assertSame([1200, 630, 'image/png'], [$size[0], $size[1], $size['mime']]);
    }

    #[DataProvider('pagesWithoutAddress')]
    public function test_other_page_shows_the_general_preview_without_its_address_nor_a_query(string $path): void
    {
        DB::enableQueryLog();

        $this->assertSame(self::GENERAL_PREVIEW, $this->preview($path));
        $this->assertStringNotContainsString('secret-token', (string) $this->get($path)->getContent());
        $this->assertSame([], DB::getQueryLog());
    }

    /**
     * @return array<string, array{string}>
     */
    public static function pagesWithoutAddress(): array
    {
        return [
            'cancellation' => ['/bookings/cancel/secret-token'],
            'confirmation' => ['/bookings/confirm/secret-token'],
            'sign-in link' => ['/customer/link?token=secret-token'],
            'deeper than a program' => ['/programs/rabaska/secret-token'],
        ];
    }

    public function test_address_of_the_program_ignores_the_host_and_the_parameters_of_the_request(): void
    {
        $this->publishedProgram();

        $preview = $this->preview('http://forged.example.org/programs/rabaska?utm_source=x');

        $this->assertSame('https://billets.example.com/programs/rabaska', $preview['og:url']);
    }

    public function test_very_long_address_shows_the_general_preview(): void
    {
        $this->assertSame(self::GENERAL_PREVIEW, $this->preview('/programs/'.str_repeat('a', 5000)));
    }

    public function test_program_page_still_opens_when_the_database_is_down(): void
    {
        Exceptions::fake();
        config(['database.connections.down' => [...config('database.connections.pgsql'), 'host' => '127.0.0.1', 'port' => 1]]);
        $connection = config('database.default');
        DB::setDefaultConnection('down');

        try {
            $preview = $this->preview('/programs/rabaska');
        } finally {
            DB::setDefaultConnection($connection);
        }

        $this->assertSame(self::GENERAL_PREVIEW, $preview);
        Exceptions::assertReportedCount(1);
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function publishedProgram(array $attributes = []): Program
    {
        return Program::factory()->create([
            'name' => 'Rabaska au coucher du soleil',
            'description' => 'Une heure sur le fleuve.',
            'slug' => 'rabaska',
            ...$attributes,
        ]);
    }

    /**
     * The title and the tags of the page, as a robot without `Accept-Language` reads them.
     *
     * @param  array<string, string>  $headers
     * @return array<string, string>
     */
    private function preview(string $uri, array $headers = ['Accept-Language' => '']): array
    {
        $document = HTMLDocument::createFromString(
            (string) $this->get($uri, $headers)->assertOk()->getContent(),
            LIBXML_NOERROR,
        );
        $preview = ['title' => $document->title];

        foreach ($document->querySelectorAll('meta[name="description"], meta[property^="og:"], meta[name^="twitter:"]') as $meta) {
            $preview[$meta->getAttribute('name') ?? $meta->getAttribute('property')] = (string) $meta->getAttribute('content');
        }

        return $preview;
    }
}
