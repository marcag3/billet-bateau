<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\Guide;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDayDate;
use App\Models\TicketType;
use App\Models\User;
use App\Models\WaterRoute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * A device whose upload got no answer sends its creations again: the row exists by then, and staff may have
 * changed it since.
 */
class PowerSyncUploadExistingRowPutTest extends TestCase
{
    use RefreshDatabase;

    private const string TRACE = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.554,45.508]]}';

    private User $user;

    private Program $program;

    private Program $otherProgram;

    private TemplateDay $templateDay;

    private TemplateDay $otherTemplateDay;

    protected function setUp(): void
    {
        parent::setUp();

        $this->user = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->user)->create();
        $this->otherProgram = Program::factory()->withOwner(User::factory()->create())->create();
        $this->templateDay = TemplateDay::factory()->forProgram($this->program)->create();
        $this->otherTemplateDay = TemplateDay::factory()->forProgram($this->otherProgram)->create();
    }

    /**
     * @param  array<string, mixed>  $minimalData
     * @param  array<string, mixed>  $defaults
     */
    #[DataProvider('creations')]
    public function test_a_creation_sent_again_the_next_day_changes_nothing(string $type, array $minimalData, array $defaults): void
    {
        $id = (string) Str::ulid();
        $data = [...$this->parent($type), ...$minimalData];

        $this->uploadPut($type, $id, $data)->assertJsonPath('results.0.status', 'applied');
        $this->assertDatabaseHas($type, ['id' => $id, ...$defaults]);
        $created = $this->row($type, $id);

        $this->travel(1)->days();
        $this->uploadPut($type, $id, $data)->assertJsonPath('results.0.status', 'applied');

        $this->assertSame($created, $this->row($type, $id));
    }

    /**
     * @return array<string, array{string, array<string, mixed>, array<string, mixed>}>
     */
    public static function creations(): array
    {
        return [
            'boats' => ['boats', ['capacity' => 4], ['name' => 'Untitled', 'notes' => null, 'boat_type_id' => null]],
            'boats with a blank name' => ['boats', ['name' => ' ', 'capacity' => 4], ['name' => 'Untitled']],
            'guides' => ['guides', ['name' => 'Marie'], ['staff_user_id' => null]],
            'template_days' => ['template_days', ['name' => 'Weekend'], []],
            'template_day_dates' => ['template_day_dates', ['service_date' => '2026-07-01'], []],
            'ticket_types' => ['ticket_types', ['title' => 'Adult'], [
                'price_cents' => null,
                'is_pay_what_you_can' => false,
                'min_per_purchase' => 0,
                'max_per_purchase' => null,
            ]],
            'water_routes' => ['water_routes', ['duration_minutes' => 60, 'trace' => self::TRACE], [
                'name' => 'Untitled',
                'preparation_minutes' => 15,
            ]],
            'products' => ['products', ['name' => 'Sunset', 'capacity' => 8], [
                'description' => null,
                'banner_object_key' => null,
            ]],
            'programs' => ['programs', [], [
                'name' => 'Untitled',
                'slug' => 'untitled',
                'theme_color' => '#000000',
                'is_active' => false,
                'timezone' => 'America/Toronto',
            ]],
            'programs with blank values' => ['programs', [
                'name' => '',
                'slug' => '',
                'theme_color' => null,
                'is_active' => null,
                'timezone' => null,
                'booking_questions' => null,
            ], ['name' => 'Untitled', 'slug' => 'untitled', 'theme_color' => '#000000']],
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     */
    #[DataProvider('creationsWithoutAName')]
    public function test_a_creation_without_a_name_gets_one_in_the_language_of_the_app(string $type, array $data): void
    {
        $id = (string) Str::ulid();

        $this->withHeader('Accept-Language', 'fr')
            ->uploadPut($type, $id, [...$this->parent($type), ...$data])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas($type, ['id' => $id, 'name' => 'Sans nom']);
    }

    /**
     * @return array<string, array{string, array<string, mixed>}>
     */
    public static function creationsWithoutAName(): array
    {
        return [
            'boats' => ['boats', ['capacity' => 4]],
            'boat_types' => ['boat_types', []],
            'water_routes' => ['water_routes', ['duration_minutes' => 60, 'trace' => self::TRACE]],
            'programs' => ['programs', []],
        ];
    }

    /**
     * @param  array<string, mixed>  $before
     * @param  array<string, mixed>  $sent
     * @param  array<string, mixed>  $left  what the write does not mention
     */
    #[DataProvider('changes')]
    public function test_changes_the_columns_it_holds_and_leaves_the_others(string $type, array $before, array $sent, array $left): void
    {
        $row = $this->existingRow($type, [...$before, ...$left]);

        $this->uploadPut($type, $row->getKey(), [...$this->parent($type), ...$sent])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), ...$sent, ...$left]);
    }

    /**
     * @return array<string, array{string, array<string, mixed>, array<string, mixed>, array<string, mixed>}>
     */
    public static function changes(): array
    {
        return [
            'boats' => ['boats', ['name' => 'Old', 'notes' => 'Old'], ['name' => 'New', 'notes' => null], ['capacity' => 7]],
            'guides' => ['guides', ['name' => 'Old'], ['name' => 'New'], []],
            'template_days' => ['template_days', ['name' => 'Old'], ['name' => 'New'], []],
            'template_day_dates' => ['template_day_dates', ['service_date' => '2026-07-01'], ['service_date' => '2026-07-02'], []],
            'ticket_types' => [
                'ticket_types',
                ['title' => 'Old', 'price_cents' => 500, 'max_per_purchase' => 5],
                ['title' => 'New', 'price_cents' => null, 'max_per_purchase' => 3],
                ['min_per_purchase' => 2, 'is_pay_what_you_can' => true],
            ],
            'water_routes' => [
                'water_routes',
                ['name' => 'Old'],
                ['name' => 'New'],
                ['duration_minutes' => 90, 'preparation_minutes' => 20],
            ],
            'products' => [
                'products',
                ['name' => 'Old', 'description' => 'Old'],
                ['name' => 'New', 'description' => null],
                ['capacity' => 9],
            ],
            'programs' => [
                'programs',
                ['name' => 'Old', 'city' => 'Old'],
                ['name' => 'New', 'city' => null, 'start_date' => '2026-05-01', 'end_date' => '2026-09-01', 'slug' => 'chosen'],
                ['theme_color' => '#ABCDEF', 'timezone' => 'Europe/Paris', 'is_active' => true],
            ],
        ];
    }

    #[DataProvider('typesOfAProgram')]
    public function test_cannot_take_over_the_row_of_another_program(string $type): void
    {
        $row = $this->existingRow($type, $type === 'template_day_dates'
            ? ['template_day_id' => $this->otherTemplateDay->getKey(), 'program_id' => $this->otherProgram->getKey()]
            : ['program_id' => $this->otherProgram->getKey()]);
        $before = $this->row($type, $row->getKey());

        $this->uploadPut($type, $row->getKey(), [
            ...$this->parent($type),
            'program_id' => $this->program->getKey(),
        ])->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors.authorization', ['This action is unauthorized.']);

        $this->assertSame($before, $this->row($type, $row->getKey()));
    }

    #[DataProvider('typesOfAProgram')]
    public function test_cannot_move_a_row_to_another_program_of_the_same_user(string $type): void
    {
        $this->otherProgram->users()->attach($this->user, ['role' => 'admin']);
        $row = $this->existingRow($type, []);
        $before = $this->row($type, $row->getKey());

        $this->uploadPut($type, $row->getKey(), [
            'program_id' => $this->otherProgram->getKey(),
            ...($type === 'template_day_dates' ? ['template_day_id' => $this->otherTemplateDay->getKey()] : []),
        ])->assertJsonPath('results.0.status', 'rejected');

        $this->assertSame($before, $this->row($type, $row->getKey()));
    }

    /**
     * @return array<string, array{string}>
     */
    public static function typesOfAProgram(): array
    {
        return [
            'boats' => ['boats'],
            'guides' => ['guides'],
            'template_days' => ['template_days'],
            'template_day_dates' => ['template_day_dates'],
            'ticket_types' => ['ticket_types'],
            'water_routes' => ['water_routes'],
            'products' => ['products'],
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     */
    #[DataProvider('incompleteCreations')]
    public function test_a_creation_without_a_required_value_is_refused_with_its_reason(string $type, array $data, string $reason): void
    {
        $id = (string) Str::ulid();

        $response = $this->uploadPut($type, $id, [...$this->parent($type), ...$data])
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertContains($reason, collect($response->json('results.0.errors'))->flatten()->all());
        $this->assertDatabaseMissing($type, ['id' => $id]);
    }

    /**
     * @return array<string, array{string, array<string, mixed>, string}>
     */
    public static function incompleteCreations(): array
    {
        $noProgram = ['program_id' => null];

        return [
            'boats: program' => ['boats', [...$noProgram, 'capacity' => 4], 'The program id field is required.'],
            'boats: capacity' => ['boats', [], 'The capacity field is required.'],
            'guides: program' => ['guides', [...$noProgram, 'name' => 'Marie'], 'Program is required.'],
            'guides: name' => ['guides', [], 'Guide name is required.'],
            'template_days: program' => ['template_days', [...$noProgram, 'name' => 'Weekend'], 'Program is required.'],
            'template_days: name' => ['template_days', [], 'The name field is required.'],
            'template_day_dates: template day' => ['template_day_dates', ['template_day_id' => null, 'service_date' => '2026-07-01'], 'Template day is required.'],
            'template_day_dates: date' => ['template_day_dates', [], 'Service date is required.'],
            'ticket_types: program' => ['ticket_types', [...$noProgram, 'title' => 'Adult'], 'Program is required.'],
            'ticket_types: title' => ['ticket_types', [], 'Title is required.'],
            'water_routes: program' => ['water_routes', [...$noProgram, 'duration_minutes' => 60, 'trace' => self::TRACE], 'Program is required.'],
            'water_routes: trace' => ['water_routes', ['duration_minutes' => 60], 'Trace geometry is required.'],
            'water_routes: duration' => ['water_routes', ['trace' => self::TRACE], 'The duration minutes field is required.'],
            'products: program' => ['products', [...$noProgram, 'name' => 'Sunset', 'capacity' => 8], 'Program is required.'],
            'products: name' => ['products', ['capacity' => 8], 'Name is required.'],
            'products: capacity' => ['products', ['name' => 'Sunset'], 'The capacity field is required.'],
        ];
    }

    #[DataProvider('numbersThatCannotBeEmpty')]
    public function test_a_number_that_cannot_be_empty_is_never_emptied(string $op, string $type, string $column): void
    {
        $row = $this->existingRow($type, [$column => 30]);

        $this->upload($op, $type, $row->getKey(), [...$this->parent($type), $column => null])
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), $column => 30]);
    }

    /**
     * @return iterable<string, array{string, string, string}>
     */
    public static function numbersThatCannotBeEmpty(): iterable
    {
        foreach (['boats' => 'capacity', 'products' => 'capacity', 'water_routes' => 'duration_minutes'] as $type => $column) {
            yield "PUT {$type}" => ['PUT', $type, $column];
            yield "PATCH {$type}" => ['PATCH', $type, $column];
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function parent(string $type): array
    {
        return match ($type) {
            'programs' => [],
            'template_day_dates' => ['template_day_id' => $this->templateDay->getKey()],
            default => ['program_id' => $this->program->getKey()],
        };
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function existingRow(string $type, array $attributes): Model
    {
        if ($type === 'programs') {
            $this->program->update($attributes);

            return $this->program;
        }

        $factory = match ($type) {
            'boats' => Boat::factory(),
            'guides' => Guide::factory(),
            'template_days' => TemplateDay::factory(),
            'template_day_dates' => TemplateDayDate::factory(),
            'ticket_types' => TicketType::factory(),
            'water_routes' => WaterRoute::factory(),
            'products' => Product::factory(),
        };

        return $factory->create([...$this->parent($type), ...$attributes]);
    }

    /**
     * @return array<string, mixed>
     */
    private function row(string $type, string $id): array
    {
        return collect((array) DB::table($type)->where('id', $id)->first())->except('updated_at')->all();
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function uploadPut(string $type, string $id, array $data): TestResponse
    {
        return $this->upload('PUT', $type, $id, $data);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function upload(string $op, string $type, string $id, array $data): TestResponse
    {
        return $this->actingAs($this->user)
            ->postJson('/api/powersync/upload', ['crud' => [['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]]])
            ->assertOk();
    }
}
