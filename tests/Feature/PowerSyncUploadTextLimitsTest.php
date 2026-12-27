<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Guide;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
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

class PowerSyncUploadTextLimitsTest extends TestCase
{
    use RefreshDatabase;

    #[DataProvider('casesSharedWithTheClient')]
    public function test_a_change_is_refused_past_the_limit_that_the_forms_give(string $type, string $column, int $max): void
    {
        $user = User::factory()->create();
        $row = $this->row($type, Program::factory()->withOwner($user)->create());
        // The server takes the accents out of a slug.
        $character = $column === 'slug' ? 'e' : 'é';

        $this->upload($user, 'PATCH', $type, $row->getKey(), [$column => str_repeat($character, $max + 1)])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonStructure(['results' => [['errors' => [$column]]]]);
        $this->upload($user, 'PATCH', $type, $row->getKey(), [$column => str_repeat($character, $max)])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame(str_repeat($character, $max), $row->refresh()->getAttribute($column));
    }

    public function test_a_new_program_is_refused_past_the_limit_of_its_description(): void
    {
        $user = User::factory()->create();
        $id = (string) Str::ulid();

        $this->upload($user, 'PUT', 'programs', $id, ['name' => 'Quai', 'description' => str_repeat('é', 1001)])
            ->assertJsonPath('results.0.status', 'rejected');
        $this->assertDatabaseMissing('programs', ['id' => $id]);

        $this->upload($user, 'PUT', 'programs', $id, ['name' => 'Quai', 'description' => str_repeat('é', 1000)])
            ->assertJsonPath('results.0.status', 'applied');
        $this->assertDatabaseHas('programs', ['id' => $id]);
    }

    #[TestWith(['PATCH'])]
    #[TestWith(['PUT'])]
    public function test_a_program_whose_description_is_already_longer_still_saves_its_other_fields(string $op): void
    {
        $user = User::factory()->create();
        $description = str_repeat('é', 1200);
        $program = Program::factory()->withOwner($user)->create(['name' => 'Avant', 'description' => $description]);

        $this->upload($user, $op, 'programs', $program->id, ['name' => 'Après'])
            ->assertJsonPath('results.0.status', 'applied');

        $program->refresh();
        $this->assertSame('Après', $program->name);
        $this->assertSame($description, $program->description);
    }

    /**
     * @return array<string, array{type: string, column: string, max: int}>
     */
    public static function casesSharedWithTheClient(): array
    {
        $json = file_get_contents(__DIR__.'/../Fixtures/text-limits.json');
        ['cases' => $cases] = json_decode((string) $json, true, flags: JSON_THROW_ON_ERROR);

        return array_combine(
            array_map(static fn (array $case): string => "{$case['type']}.{$case['column']}", $cases),
            $cases,
        );
    }

    private function row(string $type, Program $program): Model
    {
        $inProgram = ['program_id' => $program->id];

        return match ($type) {
            'programs' => $program,
            'boats' => Boat::factory()->create($inProgram),
            'boat_types' => BoatType::factory()->create($inProgram),
            'products' => Product::factory()->create($inProgram),
            'water_routes' => WaterRoute::factory()->create($inProgram),
            'ticket_types' => TicketType::factory()->create($inProgram),
            'template_days' => TemplateDay::factory()->create($inProgram),
            'guides' => Guide::factory()->create($inProgram),
            'bookings' => Booking::factory()->create($inProgram),
            'booking_tickets' => BookingTicket::factory()->create([
                'booking_id' => Booking::factory()->create($inProgram),
                'ticket_type_id' => TicketType::factory()->create($inProgram),
            ]),
        };
    }

    /**
     * @param  array<string, string>  $data
     */
    private function upload(User $user, string $op, string $type, string $id, array $data): TestResponse
    {
        return $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]],
        ])->assertOk();
    }
}
