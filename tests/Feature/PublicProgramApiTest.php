<?php

namespace Tests\Feature;

use App\Models\Booking;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class PublicProgramApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_index_includes_only_active_programs_with_link_fields(): void
    {
        $u = User::factory()->create();

        $active = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'name' => 'A Active',
        ]);

        Program::factory()->withOwner($u)->create([
            'is_active' => false,
        ]);

        $r = $this->getJson('/api/public/programs');
        $r->assertOk();

        $r->assertJsonPath('data.0.id', $active->getKey());
        $r->assertJsonPath('data.0.name', 'A Active');
        $r->assertJsonPath('data.0.path_segment', (string) $active->fresh()->slug);
    }

    public function test_index_uses_slug_in_path_segment_when_set(): void
    {
        $u = User::factory()->create();

        $p = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'name' => 'B With slug',
            'slug' => 'harbor-2026',
        ]);

        $r = $this->getJson('/api/public/programs');
        $r->assertOk();
        $r->assertJsonPath('data.0.path_segment', 'harbor-2026');
    }

    public function test_index_excludes_archived_programs(): void
    {
        $u = User::factory()->create();

        $listed = Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'name' => 'Listed',
            'start_date' => now()->subMonth()->toDateString(),
            'end_date' => now()->addMonth()->toDateString(),
        ]);

        Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'name' => 'Past season',
            'start_date' => now()->subMonths(6)->toDateString(),
            'end_date' => now()->subWeek()->toDateString(),
        ]);

        $r = $this->getJson('/api/public/programs');
        $r->assertOk();
        $r->assertJsonPath('data.0.id', $listed->getKey());
        $r->assertJsonCount(1, 'data');
    }

    public function test_show_returns_404_for_archived_program(): void
    {
        $u = User::factory()->create();
        Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'name' => 'Gone',
            'slug' => 'archived-slug',
            'start_date' => now()->subMonths(6)->toDateString(),
            'end_date' => now()->subWeek()->toDateString(),
        ]);

        $this->getJson('/api/public/programs/archived-slug')
            ->assertNotFound();
    }

    #[TestWith(['America/Toronto', '2026-08-01T03:30:00Z', true], 'west of UTC, 23:30 on the last day')]
    #[TestWith(['America/Toronto', '2026-08-01T04:30:00Z', false], 'west of UTC, 0:30 the day after')]
    #[TestWith(['Asia/Tokyo', '2026-07-31T14:30:00Z', true], 'east of UTC, 23:30 on the last day')]
    #[TestWith(['Asia/Tokyo', '2026-07-31T15:30:00Z', false], 'east of UTC, 0:30 the day after')]
    #[TestWith(['Mars/Olympus', '2026-08-01T03:30:00Z', true], 'unknown timezone, read as the default one')]
    public function test_program_stays_open_until_midnight_in_its_own_timezone(string $timezone, string $now, bool $isOpen): void
    {
        Notification::fake();
        $this->travelTo($now);
        $program = Program::factory()->create([
            'slug' => 'last-evening',
            'start_date' => '2026-05-01',
            'end_date' => '2026-07-31',
            'timezone' => $timezone,
        ]);
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addHours(3)]);
        $trip->product->forceFill(['capacity' => 10])->save();
        $ticketType = TicketType::factory()->create(['program_id' => $program->id]);

        $this->getJson('/api/public/programs')->assertOk()->assertJsonCount($isOpen ? 1 : 0, 'data');
        $this->getJson('/api/public/programs/last-evening')->assertStatus($isOpen ? 200 : 404);
        $this->getJson('/api/public/programs/last-evening/booking-options')->assertStatus($isOpen ? 200 : 404);
        $this->postJson('/api/public/programs/last-evening/bookings', [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->id,
            'ticket_quantities' => [$ticketType->id => 1],
            'contact_name' => 'Alex Guest',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
        ])->assertStatus($isOpen ? 201 : 404);
        $this->assertSame($isOpen, Gate::check('createPublic', [Booking::class, $program->fresh()]));
        $this->assertSame($isOpen, $program->fresh()->isPublished());
    }

    public function test_show_returns_404_for_inactive_program(): void
    {
        $u = User::factory()->create();
        Program::factory()->withOwner($u)->create(['is_active' => false, 'name' => 'Off', 'slug' => 'summer-2025']);

        $this->getJson('/api/public/programs/summer-2025')
            ->assertNotFound();
    }

    public function test_show_404_for_slug_with_wrong_case(): void
    {
        $u = User::factory()->create();
        Program::factory()->withOwner($u)->create(['is_active' => true, 'slug' => 'summer-run']);

        $this->getJson('/api/public/programs/SummER-RuN')
            ->assertNotFound();
    }

    public function test_show_404_for_unknown_id(): void
    {
        $this->getJson('/api/public/programs/'.(string) Str::ulid())
            ->assertNotFound();
    }

    public function test_show_404_for_unknown_slug(): void
    {
        $this->getJson('/api/public/programs/no-such-slug-xyz-12345')
            ->assertNotFound();
    }

    public function test_index_exposes_image_url_for_banner(): void
    {
        config(['media.public_base_url' => 'http://localhost:9000/app']);

        $u = User::factory()->create();
        $key = 'uploads/01ARZ3NDEKTSV4RRFFQ69G5FAV.png';
        $expected = 'http://localhost:9000/app/'.$key;
        Program::factory()->withOwner($u)->create([
            'is_active' => true,
            'banner_object_key' => $key,
        ]);

        $r = $this->getJson('/api/public/programs');
        $r->assertOk();
        $r->assertJsonPath('data.0.image_url', $expected);
    }
}
