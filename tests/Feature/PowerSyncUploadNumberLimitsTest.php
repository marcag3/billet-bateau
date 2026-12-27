<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\TicketType;
use App\Models\User;
use App\Models\WaterRoute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class PowerSyncUploadNumberLimitsTest extends TestCase
{
    use RefreshDatabase;

    #[DataProvider('casesSharedWithTheClient')]
    public function test_a_change_is_refused_past_the_limit_that_the_forms_give(string $type, string $column, int $max): void
    {
        $user = User::factory()->create();
        $row = $this->row($type, Program::factory()->withOwner($user)->create());

        $this->upload($user, 'PATCH', $type, $row->getKey(), [$column => $max + 1])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonStructure(['results' => [['errors' => [$column]]]]);
        $this->upload($user, 'PATCH', $type, $row->getKey(), [$column => $max])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame($max, $row->refresh()->getAttribute($column));
    }

    #[DataProvider('casesSharedWithTheClient')]
    public function test_a_creation_is_refused_past_the_limit_that_the_forms_give(string $type, string $column, int $max): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $id = (string) Str::ulid();
        $data = [
            'program_id' => $program->id,
            ...match ($type) {
                'boats', 'products' => ['name' => 'Un', 'capacity' => 12],
                'water_routes' => [
                    'name' => 'Un',
                    'duration_minutes' => 60,
                    'trace' => '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.5540,45.5080]]}',
                ],
                'ticket_types' => ['title' => 'Un'],
            },
        ];

        $this->upload($user, 'PUT', $type, $id, [...$data, $column => $max + 1])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonStructure(['results' => [['errors' => [$column]]]]);
        $this->assertDatabaseMissing($type, ['id' => $id]);

        $this->upload($user, 'PUT', $type, $id, $data)->assertJsonPath('results.0.status', 'applied');
    }

    #[TestWith(['boats', 'capacity', 99_999_999_999, 'fr', 'Le champ capacité ne peut pas dépasser 9999.'])]
    #[TestWith(['boats', 'capacity', 99_999_999_999, 'en', 'The capacity field must not be greater than 9999.'])]
    #[TestWith(['ticket_types', 'price_cents', 10_000_000, 'fr', 'Le prix ne peut pas dépasser 99 999,99 $.'])]
    #[TestWith(['ticket_types', 'price_cents', 10_000_000, 'en', 'The price cannot be more than $99,999.99.'])]
    #[TestWith(['boats', 'capacity', 9_223_372_036_854_775_808.0, 'fr', 'Le champ capacité ne peut pas dépasser 9999.'])]
    #[TestWith(['boats', 'capacity', 1e20, 'en', 'The capacity field must not be greater than 9999.'])]
    #[TestWith(['boats', 'capacity', -1e20, 'en', 'The capacity field must be at least 0.'])]
    #[TestWith(['ticket_types', 'price_cents', 1e30, 'fr', 'Le prix ne peut pas dépasser 99 999,99 $.'])]
    public function test_the_only_reason_gives_the_limit_as_staff_know_it(string $type, string $column, int|float $number, string $locale, string $reason): void
    {
        $user = User::factory()->create();
        $row = $this->row($type, Program::factory()->withOwner($user)->create());

        $errors = $this->upload($user, 'PATCH', $type, $row->getKey(), [$column => $number], $locale)
            ->json("results.0.errors.{$column}");

        $this->assertSame([$reason], preg_replace('/\s/u', ' ', $errors));
    }

    public function test_a_row_already_over_the_limit_still_saves_its_other_fields(): void
    {
        $user = User::factory()->create();
        $boat = Boat::factory()->create([
            'program_id' => Program::factory()->withOwner($user)->create()->id,
            'capacity' => 20_000,
        ]);

        $this->upload($user, 'PATCH', 'boats', $boat->id, ['name' => 'Après'])
            ->assertJsonPath('results.0.status', 'applied');

        $boat->refresh();
        $this->assertSame('Après', $boat->name);
        $this->assertSame(20_000, $boat->capacity);
    }

    #[TestWith(['PATCH'])]
    #[TestWith(['PUT'])]
    public function test_a_slot_takes_the_capacity_of_an_older_product_but_not_one_that_the_database_cannot_hold(string $op): void
    {
        $user = User::factory()->create();
        $day = TemplateDay::factory()->create(['program_id' => Program::factory()->withOwner($user)->create()->id]);
        $slot = TemplateDaySlot::factory()->forTemplateDay($day)->create();

        $this->upload($user, $op, 'template_day_slots', $slot->id, ['capacity' => 20_000])
            ->assertJsonPath('results.0.status', 'applied');
        $this->assertSame(20_000, $slot->refresh()->capacity);

        foreach (['capacity', 'sort_order'] as $column) {
            $this->upload($user, $op, 'template_day_slots', $slot->id, [$column => 2_147_483_648])
                ->assertJsonPath('results.0.status', 'rejected')
                ->assertJsonStructure(['results' => [['errors' => [$column]]]]);
        }
    }

    #[TestWith(['min_per_booking', 'Le minimum de billets par réservation ne peut pas dépasser 2147483647.'])]
    #[TestWith(['max_per_booking', 'Le maximum de billets par réservation ne peut pas dépasser 2147483647.'])]
    public function test_a_limit_per_booking_too_large_for_an_integer_is_refused_for_its_size(string $limit, string $reason): void
    {
        $user = User::factory()->create();
        $day = TemplateDay::factory()->create(['program_id' => Program::factory()->withOwner($user)->create()->id]);
        $slot = TemplateDaySlot::factory()->forTemplateDay($day)->create();
        $setup = static fn (string $number): array => [
            'ticket_setup' => '{"policy":"custom","allowed_ticket_type_ids":["01ARZ3NDEKTSV4RRFFQ69G5FAV"],"'.$limit.'":'.$number.'}',
        ];

        $this->upload($user, 'PATCH', 'template_day_slots', $slot->id, $setup('99999999999999999999'))
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['data.ticket_setup' => [$reason]]);
        $this->upload($user, 'PATCH', 'template_day_slots', $slot->id, $setup('20000'))
            ->assertJsonPath('results.0.status', 'applied');
    }

    /**
     * @return array<string, array{type: string, column: string, max: int}>
     */
    public static function casesSharedWithTheClient(): array
    {
        $json = file_get_contents(__DIR__.'/../Fixtures/number-limits.json');
        ['cases' => $cases] = json_decode((string) $json, true, flags: JSON_THROW_ON_ERROR);

        return array_combine(
            array_map(static fn (array $case): string => "{$case['type']}.{$case['column']}", $cases),
            $cases,
        );
    }

    /** One whose other columns accept the largest number in any of them. */
    private function row(string $type, Program $program): Model
    {
        $inProgram = ['program_id' => $program->id];

        return match ($type) {
            'boats' => Boat::factory()->create($inProgram),
            'products' => Product::factory()->create($inProgram),
            'water_routes' => WaterRoute::factory()->create([...$inProgram, 'duration_minutes' => 20_000]),
            'ticket_types' => TicketType::factory()->create([
                ...$inProgram,
                'max_per_purchase' => null,
                'depends_on_ticket_type_id' => TicketType::factory()->create($inProgram)->id,
                'max_per_reference_ticket' => 1,
            ]),
        };
    }

    /**
     * @param  array<string, int|float|string>  $data
     */
    private function upload(User $user, string $op, string $type, string $id, array $data, string $locale = 'fr'): TestResponse
    {
        return $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]],
        ], ['Accept-Language' => $locale])->assertOk();
    }
}
