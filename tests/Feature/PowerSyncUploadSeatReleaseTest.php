<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class PowerSyncUploadSeatReleaseTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    private Program $program;

    private Trip $trip;

    private TicketType $ticketType;

    protected function setUp(): void
    {
        parent::setUp();

        $this->user = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->user)->create(['is_active' => true]);
        $this->trip = $this->tripWithCapacity(2);
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create();
    }

    public function test_released_seat_goes_to_a_walk_in_and_the_boat_stays_at_capacity(): void
    {
        $this->reservedTicket();
        $absent = $this->reservedTicket();
        $walkIn = Booking::factory()->forTrip($this->trip)->create();
        $firstTicketId = (string) Str::ulid();
        $secondTicketId = (string) Str::ulid();

        $this->upload([
            $this->releasePatch($absent),
            $this->ticketPut($firstTicketId, $walkIn),
            $this->ticketPut($secondTicketId, $walkIn),
        ])
            ->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.1.status', 'applied')
            ->assertJsonPath('results.2.status', 'rejected');

        $this->assertNotNull($absent->refresh()->released_at);
        $this->assertDatabaseHas('booking_tickets', ['id' => $firstTicketId]);
        $this->assertDatabaseMissing('booking_tickets', ['id' => $secondTicketId]);
    }

    public function test_readmitted_guest_takes_a_seat_again(): void
    {
        $this->reservedTicket();
        $late = $this->reservedTicket(['released_at' => now()]);
        $voyage = $this->readyVoyage();
        $walkIn = Booking::factory()->forTrip($this->trip)->create();

        $this->upload([
            $this->passengerPut($voyage, $late),
            $this->ticketPut((string) Str::ulid(), $walkIn),
        ])
            ->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.1.status', 'rejected');
    }

    public function test_guest_readmitted_on_another_offline_device_stays_on_the_manifest_of_a_full_boat(): void
    {
        $late = $this->reservedTicket(['released_at' => now()]);
        $this->reservedTicket();
        $this->reservedTicket();
        $voyage = $this->readyVoyage();

        $this->upload([$this->passengerPut($voyage, $late)])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas('passengers', ['booking_ticket_id' => $late->getKey()]);
    }

    public function test_release_uploaded_after_the_guest_boarded_does_not_free_the_seat(): void
    {
        $this->reservedTicket();
        $boarded = $this->reservedTicket();
        $voyage = $this->readyVoyage();
        $walkIn = Booking::factory()->forTrip($this->trip)->create();

        $this->upload([$this->passengerPut($voyage, $boarded)]);
        $this->upload([
            $this->releasePatch($boarded),
            $this->ticketPut((string) Str::ulid(), $walkIn),
        ])->assertJsonPath('results.1.status', 'rejected');

        $this->assertDatabaseHas('passengers', ['booking_ticket_id' => $boarded->getKey()]);
    }

    public function test_someone_on_board_without_a_ticket_takes_a_seat(): void
    {
        $this->reservedTicket();
        $this->reservedTicket(['released_at' => now()]);
        $walkIn = Booking::factory()->forTrip($this->trip)->create();
        Passenger::factory()->forVoyage($this->readyVoyage())->create(['booking_id' => $walkIn->getKey()]);

        $this->upload([
            $this->ticketPut((string) Str::ulid(), Booking::factory()->forTrip($this->trip)->create()),
            $this->ticketPut((string) Str::ulid(), $walkIn),
        ])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.1.status', 'applied');
    }

    public function test_seat_can_be_taken_back_only_while_there_is_room(): void
    {
        $first = $this->reservedTicket(['released_at' => now()]);
        $second = $this->reservedTicket(['released_at' => now()]);
        $this->reservedTicket();

        $this->upload([
            $this->entry('PATCH', 'booking_tickets', $first->getKey(), ['released_at' => null]),
            $this->entry('PATCH', 'booking_tickets', $second->getKey(), ['released_at' => null]),
        ])
            ->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.1.status', 'rejected');

        $this->assertNull($first->refresh()->released_at);
        $this->assertNotNull($second->refresh()->released_at);
    }

    public function test_booking_moved_to_another_trip_reserves_its_seats_again(): void
    {
        $ticket = $this->reservedTicket(['released_at' => now()]);
        $fullTrip = $this->tripWithCapacity(0);
        $laterTrip = $this->tripWithCapacity(1);

        $this->upload([
            $this->entry('PATCH', 'bookings', $ticket->booking_id, ['trip_id' => $fullTrip->getKey()]),
        ])->assertJsonPath('results.0.status', 'rejected');
        $this->assertNotNull($ticket->refresh()->released_at);

        $this->upload([
            $this->entry('PATCH', 'bookings', $ticket->booking_id, ['trip_id' => $laterTrip->getKey()]),
        ])->assertJsonPath('results.0.status', 'applied');
        $this->assertNull($ticket->refresh()->released_at);
    }

    public function test_release_made_offline_for_the_previous_trip_does_not_free_the_seat_on_the_new_one(): void
    {
        $ticket = $this->reservedTicket();
        $laterTrip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addHours(3)]);
        $ticket->booking->update(['trip_id' => $laterTrip->getKey()]);

        $this->upload([$this->releasePatch($ticket)])->assertJsonPath('results.0.status', 'applied');

        $this->assertNull($ticket->refresh()->released_at);
    }

    public function test_release_does_not_email_the_guest(): void
    {
        Notification::fake();
        $ticket = $this->reservedTicket();

        $this->upload([$this->releasePatch($ticket)])->assertJsonPath('results.0.status', 'applied');

        Notification::assertNothingSent();
    }

    public function test_release_forbids_non_member(): void
    {
        $ticket = $this->reservedTicket();
        $this->user = User::factory()->create();

        $this->upload([$this->releasePatch($ticket)])->assertJsonPath('results.0.status', 'rejected');

        $this->assertNull($ticket->refresh()->released_at);
    }

    public function test_public_booking_offers_and_sells_released_seats(): void
    {
        $this->reservedTicket();
        $this->reservedTicket(['released_at' => now()]);
        $url = "/api/public/programs/{$this->program->slug}";

        $this->getJson("{$url}/booking-options")
            ->assertOk()
            ->assertJsonPath('data.trips.0.remaining_capacity', 1);

        $payload = [
            'guest_token' => Str::random(64),
            'trip_id' => $this->trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => 1],
            'contact_name' => 'Guest',
            'contact_email' => 'guest@example.com',
            'country' => 'CA',
            'custom_answers' => [],
        ];
        $this->postJson("{$url}/bookings", $payload)->assertCreated();
        $this->postJson("{$url}/bookings", [...$payload, 'guest_token' => Str::random(64), 'contact_email' => 'other@example.com'])
            ->assertUnprocessable();
    }

    private function tripWithCapacity(int $capacity): Trip
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create([
            'scheduled_departure_at' => now()->addMinutes(5),
        ]);
        $trip->product->update(['capacity' => $capacity]);

        return $trip;
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function reservedTicket(array $attributes = []): BookingTicket
    {
        return BookingTicket::factory()->create([
            'booking_id' => Booking::factory()->forTrip($this->trip)->create()->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
            ...$attributes,
        ]);
    }

    private function readyVoyage(): Voyage
    {
        return Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud): TestResponse
    {
        return $this->actingAs($this->user)
            ->postJson('/api/powersync/upload', ['crud' => $crud])
            ->assertOk();
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, array $data): array
    {
        return ['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data];
    }

    /**
     * @return array<string, mixed>
     */
    private function releasePatch(BookingTicket $ticket): array
    {
        return $this->entry('PATCH', 'booking_tickets', $ticket->getKey(), [
            'released_at' => now()->toJSON(),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function ticketPut(string $ticketId, Booking $booking): array
    {
        return $this->entry('PUT', 'booking_tickets', $ticketId, [
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
            'name' => 'Walk-in',
            'country' => 'CA',
            'custom_fields' => [],
            'released_at' => null,
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function passengerPut(Voyage $voyage, BookingTicket $ticket): array
    {
        return $this->entry('PUT', 'passengers', (string) Str::ulid(), [
            'voyage_id' => $voyage->getKey(),
            'name' => 'Guest',
            'booking_id' => $ticket->booking_id,
            'booking_ticket_id' => $ticket->getKey(),
        ]);
    }
}
