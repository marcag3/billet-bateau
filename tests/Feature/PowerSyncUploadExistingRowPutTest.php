<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Guide;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDayDate;
use App\Models\TemplateDaySlot;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\WaterRoute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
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
            'boat_types' => ['boat_types', [], ['name' => 'Untitled', 'banner_object_key' => null]],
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
            'water_routes whose trace is left out' => ['water_routes', ['duration_minutes' => 60], ['trace' => null]],
            'water_routes whose trace is empty' => ['water_routes', ['duration_minutes' => 60, 'trace' => null], ['trace' => null]],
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
            'programs whose name leaves nothing of a slug' => ['programs', ['name' => '🚤', 'booking_questions' => null], ['slug' => 'program']],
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
            'boat_types' => ['boat_types', ['name' => 'Old'], ['name' => 'New'], ['banner_object_key' => 'uploads/01ARZ3NDEKTSV4RRFFQ69G5FAV.png']],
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

    #[TestWith(['PUT'])]
    #[TestWith(['PATCH'])]
    public function test_a_slot_moves_to_another_day_of_its_program_only(string $op): void
    {
        $slot = $this->existingRow('template_day_slots', []);
        $sibling = TemplateDay::factory()->forProgram($this->program)->create();

        $this->upload($op, 'template_day_slots', $slot->getKey(), ['template_day_id' => $sibling->getKey()])
            ->assertJsonPath('results.0.status', 'applied');
        $this->upload($op, 'template_day_slots', $slot->getKey(), ['template_day_id' => $this->otherTemplateDay->getKey()])
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('template_day_slots', ['id' => $slot->getKey(), 'template_day_id' => $sibling->getKey()]);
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
            'boat_types' => ['boat_types'],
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
            'boats: program' => ['boats', [...$noProgram, 'capacity' => 4], 'The program field is required.'],
            'boats: capacity' => ['boats', [], 'The capacity field is required.'],
            'guides: program' => ['guides', [...$noProgram, 'name' => 'Marie'], 'The program field is required.'],
            'guides: name' => ['guides', [], 'The name field is required.'],
            'template_days: program' => ['template_days', [...$noProgram, 'name' => 'Weekend'], 'The program field is required.'],
            'template_days: name' => ['template_days', [], 'The name field is required.'],
            'template_day_dates: template day' => ['template_day_dates', ['template_day_id' => null, 'service_date' => '2026-07-01'], 'The template day field is required.'],
            'template_day_dates: date' => ['template_day_dates', [], 'The date field is required.'],
            'ticket_types: program' => ['ticket_types', [...$noProgram, 'title' => 'Adult'], 'The program field is required.'],
            'ticket_types: title' => ['ticket_types', [], 'The title field is required.'],
            'water_routes: program' => ['water_routes', [...$noProgram, 'duration_minutes' => 60, 'trace' => self::TRACE], 'The program field is required.'],
            'water_routes: duration' => ['water_routes', ['trace' => self::TRACE], 'The duration field is required.'],
            'products: program' => ['products', [...$noProgram, 'name' => 'Sunset', 'capacity' => 8], 'The program field is required.'],
            'products: name' => ['products', ['capacity' => 8], 'The name field is required.'],
            'products: capacity' => ['products', ['name' => 'Sunset'], 'The capacity field is required.'],
        ];
    }

    #[DataProvider('valuesThatCannotBeEmpty')]
    public function test_a_value_that_cannot_be_empty_is_never_emptied(string $op, string $type, string $column, mixed $value): void
    {
        $row = $this->existingRow($type, [$column => $value]);

        $this->upload($op, $type, $row->getKey(), [...$this->parent($type), $column => null])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonStructure(['results' => [['errors' => [$column]]]]);

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), $column => $value]);
    }

    /**
     * @return iterable<string, array{string, string, string, mixed}>
     */
    public static function valuesThatCannotBeEmpty(): iterable
    {
        $values = [
            ['boats', 'capacity', 30],
            ['products', 'capacity', 30],
            ['water_routes', 'duration_minutes', 30],
            ['trips', 'product_id', '01ARZ3NDEKTSV4RRFFQ69G5FAV'],
            ['trips', 'scheduled_departure_at', '2026-07-01 14:00:00'],
            ['template_day_slots', 'departure_time', '09:30:00'],
            ['template_day_slots', 'sort_order', 3],
            ['programs', 'slug', 'quai'],
            ['programs', 'theme_color', '#ABCDEF'],
            ['programs', 'is_active', true],
            ['programs', 'timezone', 'Europe/Paris'],
            ['programs', 'start_date', '2026-05-01'],
            ['programs', 'end_date', '2099-09-01'],
        ];
        foreach ($values as [$type, $column, $value]) {
            yield "PUT {$type}.{$column}" => ['PUT', $type, $column, $value];
            yield "PATCH {$type}.{$column}" => ['PATCH', $type, $column, $value];
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function parent(string $type): array
    {
        return match ($type) {
            'programs' => [],
            'template_day_dates', 'template_day_slots' => ['template_day_id' => $this->templateDay->getKey()],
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
            'boat_types' => BoatType::factory(),
            'guides' => Guide::factory(),
            'template_days' => TemplateDay::factory(),
            'template_day_dates' => TemplateDayDate::factory(),
            'ticket_types' => TicketType::factory(),
            'water_routes' => WaterRoute::factory(),
            'products' => Product::factory(),
            'trips' => Trip::factory(),
            'template_day_slots' => TemplateDaySlot::factory(),
        };
        if ($type === 'trips' && isset($attributes['product_id'])) {
            Product::factory()->create(['id' => $attributes['product_id'], ...$this->parent('products')]);
        }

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
