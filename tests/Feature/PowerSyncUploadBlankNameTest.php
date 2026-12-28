<?php

namespace Tests\Feature;

use App\Actions\PowerSync\PowerSyncCrudAction;
use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Guide;
use App\Models\Passenger;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionMethod;
use Tests\TestCase;

class PowerSyncUploadBlankNameTest extends TestCase
{
    use RefreshDatabase;

    private const string TRACE = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.554,45.508]]}';

    /** The column that holds the name of each type, and how staff know it. */
    private const array NAMES = [
        'programs' => ['name', 'nom'],
        'boats' => ['name', 'nom'],
        'boat_types' => ['name', 'nom'],
        'water_routes' => ['name', 'nom'],
        'template_days' => ['name', 'nom'],
        'guides' => ['name', 'nom'],
        'products' => ['name', 'nom'],
        'ticket_types' => ['title', 'titre'],
        'bookings' => ['contact_name', 'nom du contact'],
        'booking_tickets' => ['name', 'nom'],
        'passengers' => ['name', 'nom'],
    ];

    private const array BLANKS = ['null' => null, 'empty' => '', 'spaces' => '   ', 'invisible' => "\u{200B}\u{00A0}"];

    private User $user;

    private Program $program;

    protected function setUp(): void
    {
        parent::setUp();

        $this->user = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->user)->create();
    }

    #[DataProvider('blankNames')]
    public function test_a_creation_with_a_blank_name_is_refused(string $type, ?string $blank): void
    {
        [$column, $label] = self::NAMES[$type];
        $id = (string) Str::ulid();
        $data = $this->creation($type);

        $this->upload('PUT', $type, $id, [...$data, $column => $blank])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', [$column => ["Le champ {$label} est obligatoire."]]);
        $this->assertDatabaseMissing($type, ['id' => $id]);

        $this->upload('PUT', $type, $id, [...$data, $column => 'Un nom'])
            ->assertJsonPath('results.0.status', 'applied');
        $this->assertDatabaseHas($type, ['id' => $id, $column => 'Un nom']);
    }

    #[DataProvider('blankNames')]
    public function test_a_change_to_a_blank_name_is_refused(string $type, ?string $blank): void
    {
        [$column, $label] = self::NAMES[$type];
        $row = $this->row($type, [$column => 'Avant']);

        $this->upload('PATCH', $type, $row->getKey(), [$column => $blank])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', [$column => ["Le champ {$label} est obligatoire."]]);

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), $column => 'Avant']);
    }

    /**
     * @return iterable<string, array{string, ?string}>
     */
    public static function blankNames(): iterable
    {
        foreach (array_keys(self::NAMES) as $type) {
            foreach (self::BLANKS as $kind => $blank) {
                yield "{$type}: {$kind}" => [$type, $blank];
            }
        }
    }

    /**
     * @param  array<string, mixed>  $change
     */
    #[DataProvider('changesOfNamelessRows')]
    public function test_a_row_saved_without_a_name_still_saves_its_other_fields(string $op, string $type, array $change): void
    {
        [$column] = self::NAMES[$type];
        $row = $this->row($type, []);
        DB::table($type)->where('id', $row->getKey())->update([$column => '']);

        $this->upload($op, $type, $row->getKey(), $change)->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), $column => '', ...$change]);
    }

    /**
     * @return iterable<string, array{string, string, array<string, mixed>}>
     */
    public static function changesOfNamelessRows(): iterable
    {
        $changes = [
            'programs' => ['city' => 'Québec'],
            'boats' => ['notes' => 'Une rame'],
            'boat_types' => ['banner_object_key' => null],
            'water_routes' => ['duration_minutes' => 75],
            'template_days' => [],
            'guides' => ['staff_user_id' => null],
            'products' => ['description' => 'Au couchant'],
            'ticket_types' => ['price_cents' => 1200],
            'bookings' => ['contact_phone' => '418 555-0101'],
            'booking_tickets' => ['country' => 'FR'],
            'passengers' => ['notes' => 'Au soleil'],
        ];
        foreach ($changes as $type => $change) {
            yield "PATCH {$type}" => ['PATCH', $type, $change];
            // A creation of these sent again never changes the row, or replaces all of it.
            if (! in_array($type, ['bookings', 'booking_tickets', 'passengers'], true)) {
                yield "PUT {$type}" => ['PUT', $type, $change];
            }
        }
    }

    /**
     * The rule of a column is written once, for the creation: a change only adds that it may leave the column out.
     *
     * @param  class-string<PowerSyncCrudAction<*, *>>  $applier
     */
    #[DataProvider('appliers')]
    public function test_a_creation_and_a_change_follow_the_same_rule_for_each_column(string $applier): void
    {
        $action = app($applier);
        $creation = new ReflectionMethod($action, 'putDataClass')->invoke($action)::rules();
        $change = new ReflectionMethod($action, 'patchDataClass')->invoke($action)::rules();
        $withoutSometimes = static fn (array $rules): array => array_values(array_diff_key($rules, array_flip(array_keys($rules, 'sometimes', true))));

        $shared = array_intersect_key($change, $creation);
        $this->assertNotEmpty($shared);
        foreach ($shared as $column => $rules) {
            $this->assertContains('sometimes', $rules, $column);
            $this->assertEquals($withoutSometimes($creation[$column]), $withoutSometimes($rules), $column);
        }
    }

    /**
     * @return iterable<string, array{class-string}>
     */
    public static function appliers(): iterable
    {
        foreach (glob(__DIR__.'/../../app/Actions/PowerSync/Apply*PowerSyncCrudAction.php') ?: [] as $file) {
            $name = basename($file, '.php');
            // Their rows are only created and deleted.
            if (! in_array($name, ['ApplyVoyageBoatPowerSyncCrudAction', 'ApplyVoyageGuidePowerSyncCrudAction'], true)) {
                yield $name => ["App\\Actions\\PowerSync\\{$name}"];
            }
        }
    }

    /**
     * All that the creation needs, except the name.
     *
     * @return array<string, mixed>
     */
    private function creation(string $type): array
    {
        $inProgram = ['program_id' => $this->program->getKey()];

        return match ($type) {
            'programs' => [],
            'boats', 'products' => [...$inProgram, 'capacity' => 8],
            'water_routes' => [...$inProgram, 'duration_minutes' => 60, 'trace' => self::TRACE],
            'bookings' => [...$inProgram, 'trip_id' => $this->trip()->getKey()],
            'booking_tickets' => [
                'booking_id' => Booking::factory()->create([...$inProgram, 'trip_id' => $this->trip()->getKey()])->getKey(),
                'ticket_type_id' => TicketType::factory()->create($inProgram)->getKey(),
            ],
            'passengers' => ['voyage_id' => $this->voyage()->getKey()],
            default => $inProgram,
        };
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function row(string $type, array $attributes): Model
    {
        if ($type === 'programs') {
            $this->program->update($attributes);

            return $this->program;
        }

        $factory = match ($type) {
            'boats' => Boat::factory(),
            'boat_types' => BoatType::factory(),
            'water_routes' => WaterRoute::factory(),
            'template_days' => TemplateDay::factory(),
            'guides' => Guide::factory(),
            'products' => Product::factory(),
            'ticket_types' => TicketType::factory(),
            'bookings' => Booking::factory(),
            'booking_tickets' => BookingTicket::factory(),
            'passengers' => Passenger::factory(),
        };

        return $factory->create([...$this->creation($type), ...$attributes]);
    }

    private function trip(): Trip
    {
        return Trip::factory()->create([
            'program_id' => $this->program->getKey(),
            'product_id' => Product::factory()->create(['program_id' => $this->program->getKey()])->getKey(),
        ]);
    }

    private function voyage(): Voyage
    {
        return Voyage::factory()->create([
            'program_id' => $this->program->getKey(),
            'trip_id' => $this->trip()->getKey(),
            'water_route_id' => WaterRoute::factory()->create(['program_id' => $this->program->getKey()])->getKey(),
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function upload(string $op, string $type, string $id, array $data): TestResponse
    {
        return $this->actingAs($this->user)
            ->withHeader('Accept-Language', 'fr')
            ->postJson('/api/powersync/upload', ['crud' => [['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]]])
            ->assertOk();
    }
}
