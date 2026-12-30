<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
use App\Enums\ProgramRole;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Guide;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Support\Bookings\TicketTypeDependencies;
use App\Support\Trips\TripSeatOccupancy;
use Database\Seeders\LocalDemoSeeder;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

class LocalDemoSeederTest extends TestCase
{
    use RefreshDatabase;

    public function test_seeds_an_account_that_manages_a_full_trip_leaving_in_five_minutes(): void
    {
        $this->freezeSecond();

        $this->seed(LocalDemoSeeder::class);

        $trip = $this->fullTrips()->with(['program', 'product'])->sole();
        $user = User::query()->where('email', LocalDemoSeeder::EMAIL)->sole();
        $this->assertTrue($trip->program->userCanManage($user->getKey()));
        $this->assertTrue($trip->scheduled_departure_at->equalTo(now()->addMinutes(5)));
        $this->assertSame($trip->product->capacity, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    public function test_seeds_a_second_account_that_only_manages_the_first_program(): void
    {
        $this->seed(LocalDemoSeeder::class);

        $colleague = User::query()->where('email', LocalDemoSeeder::SECOND_EMAIL)->sole();
        $this->assertSame([LocalDemoSeeder::PROGRAM_SLUG], $colleague->programs()->pluck('slug')->all());
        $this->postJson('/login', ['email' => $colleague->email, 'password' => LocalDemoSeeder::PASSWORD])->assertSuccessful();
        $this->assertAuthenticatedAs($colleague);
    }

    public function test_seeds_a_template_day_once_whose_slots_can_become_trips(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $this->seed(LocalDemoSeeder::class);

        $templateDay = TemplateDay::query()->sole();
        $this->assertSame(LocalDemoSeeder::PROGRAM_SLUG, $templateDay->program->slug);
        $slots = TemplateDaySlot::query()->with('product')->where('template_day_id', $templateDay->getKey())->orderBy('sort_order')->get();
        $this->assertSame(['09:00:00', '13:30:00'], $slots->pluck('departure_time')->all());
        $this->assertSame([$templateDay->program_id], $slots->pluck('product.program_id')->unique()->all());
    }

    /**
     * @param  list<int>  $expectedSeats  Seats taken by trip, in the order of departure.
     */
    #[DataProvider('statesOfTheOtherTrips')]
    public function test_seeds_a_trip_in_each_state_with_the_seats_of_its_manifest(VoyageStatus $status, int $boats, array $expectedSeats, int $passengers): void
    {
        $this->seed(LocalDemoSeeder::class);

        $voyages = Voyage::query()
            ->where('status', $status)
            ->with('trip')
            ->withCount(['boats', 'guides', 'passengers'])
            ->get()
            ->sortBy('trip.scheduled_departure_at')
            ->values();
        $this->assertSame($voyages->modelKeys(), $voyages->pluck('trip_id')->all(), 'A departure has the id of its trip.');
        $this->assertSame($expectedSeats, $voyages->map(fn (Voyage $voyage): int => TripSeatOccupancy::forTrip($voyage->trip_id))->values()->all());
        $this->assertSame($passengers, $voyages->sum('passengers_count'));
        $this->assertSame($boats, $voyages->sum('boats_count'));
        $this->assertSame($boats, $voyages->sum('guides_count'));
    }

    /**
     * @return array<string, array{VoyageStatus, int, list<int>, int}>
     */
    public static function statesOfTheOtherTrips(): array
    {
        return [
            'boarding with a group on 12 seats, boarding, then overbooked on 4' => [VoyageStatus::Ready, 0, [11, 3, 5], 14],
            'on the water, with an absent guest' => [VoyageStatus::Underway, 1, [4], 3],
            'completed' => [VoyageStatus::Completed, 1, [3], 3],
            'cancelled' => [VoyageStatus::Cancelled, 0, [0], 0],
        ];
    }

    public function test_seeds_a_group_of_ten_with_a_seat_given_away_an_unconfirmed_booking_and_a_cancelled_one_that_boarded(): void
    {
        $this->freezeSecond();

        $this->seed(LocalDemoSeeder::class);

        $trip = $this->groupTrips()->with('product')->sole();
        $this->assertSame(12, $trip->product->capacity);
        $bookings = $trip->bookings()->withTrashed()->withCount(['bookingTickets', 'passengers'])->get();

        $group = $bookings->where('booking_tickets_count', 10)->sole();
        $this->assertSame(6, $group->passengers_count);
        $this->assertSame(3, $group->bookingTickets()->distinct()->count('ticket_type_id'));
        $released = $group->bookingTickets()->whereNotNull('released_at')->sole();
        $this->assertEquals(now(), $released->released_at);
        $this->assertTrue($released->passengers->isEmpty());

        $unconfirmed = $bookings->whereNotNull('confirmation_expires_at')->sole();
        $this->assertEquals(now()->addMinutes(5), $unconfirmed->confirmation_expires_at);
        $this->assertSame(0, $unconfirmed->passengers_count);

        $cancelled = $bookings->whereNotNull('deleted_at')->sole();
        $this->assertSame(BookingCancelledBy::Customer, $cancelled->cancelled_by);
        $this->assertSame([2, 1], [$cancelled->booking_tickets_count, $cancelled->passengers_count]);
    }

    public function test_seeds_long_names_that_show_a_text_sticking_out_of_the_card(): void
    {
        $this->seed(LocalDemoSeeder::class);

        $bookings = $this->groupTrips()->sole()->bookings();
        $waiting = (clone $bookings)->doesntHave('passengers')->sole();
        $this->assertSame('Marie-Christine Tremblay-Desrochers', $waiting->contact_name);
        $this->assertSame([$waiting->contact_name], $waiting->bookingTickets->pluck('name')->all());
        $boardedNames = $bookings->has('passengers')->sole()->passengers->pluck('name');
        $this->assertContains('marieantoinette.desrochers@example.com', $boardedNames, 'A name without a space cannot wrap between words.');
    }

    public function test_offers_ticket_types_that_show_a_price_a_maximum_a_link_and_a_free_type_and_asks_a_question(): void
    {
        $this->seed(LocalDemoSeeder::class);

        $options = $this->getJson(route('api.public.programs.booking-options', ['program' => LocalDemoSeeder::PROGRAM_SLUG]))->assertOk();
        $types = $options->collect('data.ticket_types')->keyBy('title');
        $this->assertEqualsCanonicalizing(['Adulte', 'Aîné', 'Enfant'], $types->keys()->all());
        $this->assertSame([2500, 2000, 0], [$types['Adulte']['price_cents'], $types['Aîné']['price_cents'], $types['Enfant']['price_cents']]);
        $this->assertSame([null, 2, null], [$types['Adulte']['max_per_purchase'], $types['Aîné']['max_per_purchase'], $types['Enfant']['max_per_purchase']]);
        $this->assertSame([$types['Adulte']['id'], 2], [$types['Enfant']['depends_on_ticket_type_id'], $types['Enfant']['max_per_reference_ticket']]);
        $options->assertJsonPath('data.booking_questions', ['Savez-vous nager ?']);
    }

    public function test_seeds_bookings_that_follow_the_rules_of_an_online_booking(): void
    {
        $this->seed(LocalDemoSeeder::class);

        $this->assertBookingsAreValid();
    }

    public function test_running_again_over_the_data_of_an_earlier_version_makes_its_bookings_valid(): void
    {
        $this->seed(LocalDemoSeeder::class);
        TicketType::query()->update(['price_cents' => 0, 'max_per_purchase' => null, 'depends_on_ticket_type_id' => null, 'max_per_reference_ticket' => null]);
        Program::query()->update(['booking_questions' => '[]']);
        BookingTicket::query()->update(['custom_fields' => '[]']);
        $answered = BookingTicket::query()->whereRelation('booking.program', 'slug', LocalDemoSeeder::PROGRAM_SLUG)->firstOrFail();
        $answered->update(['custom_fields' => ['Savez-vous nager ?' => 'Non']]);
        $tripsCount = Trip::query()->count();

        $this->seed(LocalDemoSeeder::class);

        $this->assertDatabaseCount('trips', $tripsCount);
        $this->assertSame(['Savez-vous nager ?' => 'Non'], $answered->refresh()->custom_fields);
        $this->assertBookingsAreValid();
    }

    public function test_seeds_a_second_program_in_another_time_zone_with_only_its_own_data(): void
    {
        $this->freezeSecond();

        $this->seed(LocalDemoSeeder::class);

        $first = Program::query()->where('slug', LocalDemoSeeder::PROGRAM_SLUG)->sole();
        $second = Program::query()->where('slug', LocalDemoSeeder::SECOND_PROGRAM_SLUG)->sole();
        $user = User::query()->where('email', LocalDemoSeeder::EMAIL)->sole();
        $this->assertSame([ProgramRole::Owner, ProgramRole::Owner], [$first->userRole($user->getKey()), $second->userRole($user->getKey())]);
        $this->assertSame(['America/Toronto', 'Europe/Paris'], [$first->refresh()->timezone, $second->timezone]);

        $trip = $second->trips()->with(['product.boatType', 'product.waterRoute', 'bookings.bookingTickets.ticketType'])->sole();
        $booking = $trip->bookings->sole();
        $this->assertEquals(now()->addMinutes(30), $trip->scheduled_departure_at);
        $ownRecords = [
            $trip->product, $trip->product->boatType, $trip->product->waterRoute, $booking->bookingTickets->first()->ticketType,
            $second->boats()->sole(), Guide::query()->where('program_id', $second->getKey())->sole(), $second->ticketTypes()->sole(),
        ];
        foreach ($ownRecords as $record) {
            $this->assertSame($second->getKey(), $record->program_id, $record::class);
        }

        $names = [$second->name, $booking->contact_name, ...$booking->bookingTickets->pluck('name'), ...array_map(fn ($record): string => $record->name ?? $record->title, $ownRecords)];
        foreach ($names as $name) {
            $this->assertStringContainsString('Paris', $name);
        }
    }

    public function test_leaves_the_other_programs_as_they_are(): void
    {
        $this->travelTo(now()->subDay());
        $trip = Trip::factory()->create();
        Guide::factory()->create(['program_id' => $trip->program_id, 'name' => 'Guide Paris']);
        $rowsOfTheProgram = fn (): array => array_map(
            fn (string $table): array => $this->app['db']->table($table)->where('program_id', $trip->program_id)->orderBy('id')->get()->all(),
            ['trips', 'products', 'guides', 'boats', 'boat_types', 'water_routes', 'ticket_types'],
        );
        $before = [$rowsOfTheProgram(), $trip->program->fresh()->getAttributes()];
        $this->travelBack();

        $this->seed(LocalDemoSeeder::class);

        $this->assertEquals($before, [$rowsOfTheProgram(), $trip->program->fresh()->getAttributes()]);
    }

    public function test_shows_the_addresses_of_both_control_panels(): void
    {
        Artisan::call('db:seed', ['--class' => LocalDemoSeeder::class]);

        $output = Artisan::output();
        foreach (Program::query()->pluck('id', 'name') as $name => $id) {
            $this->assertMatchesRegularExpression("~{$name}.*/app/programs/{$id}/control-context/control~", $output);
        }
        $this->assertDatabaseCount('programs', 2);
    }

    public function test_sends_no_email(): void
    {
        Mail::fake();
        Notification::fake();

        $this->seed(LocalDemoSeeder::class);

        Mail::assertNothingOutgoing();
        Notification::assertNothingSent();
        $this->assertSame(0, Booking::withTrashed()->whereNotNull('contact_email')->count(), 'A later action on the booking would send one.');
    }

    public function test_seeds_two_empty_trips_of_the_same_product_that_guests_can_book_online(): void
    {
        $this->freezeSecond();

        $this->seed(LocalDemoSeeder::class);

        $trips = $this->getJson(route('api.public.programs.booking-options', ['program' => LocalDemoSeeder::PROGRAM_SLUG]))
            ->assertOk()
            ->collect('data.trips')
            ->where('remaining_capacity', 4)
            ->values();
        $this->assertCount(2, $trips);
        $this->assertSame($trips[0]['product_id'], $trips[1]['product_id']);
        $this->assertTrue(now()->addHours(3)->equalTo($trips[0]['scheduled_departure_at']));
        $this->assertTrue(now()->addHours(24)->equalTo($trips[1]['scheduled_departure_at']));
    }

    public function test_running_again_moves_the_unused_trips_without_duplicates(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $tables = ['users', 'programs', 'program_user', 'products', 'boats', 'boat_types', 'guides', 'water_routes', 'ticket_types', 'trips', 'bookings', 'booking_tickets', 'voyages', 'voyage_boat', 'voyage_guide', 'passengers'];
        $countRows = fn (): array => array_map(fn (string $table): int => $this->app['db']->table($table)->count(), $tables);
        $rowsAfterFirstRun = $countRows();
        $passwordHashes = fn (): array => User::query()->orderBy('email')->pluck('password', 'email')->all();
        $hashesAfterFirstRun = $passwordHashes();

        $this->travel(1)->hours();
        $this->freezeSecond();
        $this->seed(LocalDemoSeeder::class);

        $this->assertSame($rowsAfterFirstRun, $countRows());
        $this->assertSame($hashesAfterFirstRun, $passwordHashes(), 'A new hash signs the account out.');
        $this->assertEquals(
            [
                now()->subHours(3), now()->subMinutes(20), now()->addMinutes(5), now()->addMinutes(5), now()->addMinutes(20),
                now()->addMinutes(40), now()->addHour(), now()->addHours(3), now()->addHours(24),
            ],
            $this->tripsOf(LocalDemoSeeder::PROGRAM_SLUG)->oldest('scheduled_departure_at')->pluck('scheduled_departure_at')->all(),
        );
        $this->assertEquals([now()->addMinutes(30)], $this->tripsOf(LocalDemoSeeder::SECOND_PROGRAM_SLUG)->pluck('scheduled_departure_at')->all());
        $completed = Voyage::query()->where('status', VoyageStatus::Completed)->sole();
        $this->assertEquals([now()->subHours(3), now()->subHours(2)], [$completed->started_at, $completed->arrived_at]);
        $this->assertEquals(now()->subMinutes(20), Voyage::query()->where('status', VoyageStatus::Underway)->sole()->started_at);
        $this->assertEquals(now()->addMinutes(5), Booking::query()->whereNotNull('confirmation_expires_at')->sole()->confirmation_expires_at);
        $this->assertEquals(now(), BookingTicket::query()->whereNotNull('released_at')->sole()->released_at);
    }

    public function test_running_again_after_staff_confirmed_the_booking_of_the_group_trip_adds_a_fresh_one(): void
    {
        $this->freezeSecond();
        $this->seed(LocalDemoSeeder::class);
        $used = $this->groupTrips()->sole();
        $used->bookings()->whereNotNull('confirmation_expires_at')->sole()->update(['confirmation_expires_at' => null]);
        $usedDeparture = $used->scheduled_departure_at;

        $this->travel(1)->hours();
        $this->seed(LocalDemoSeeder::class);

        $this->assertEquals($usedDeparture, $used->refresh()->scheduled_departure_at);
        $this->assertSame(2, $this->groupTrips()->count());
    }

    public function test_running_again_after_a_trial_adds_a_fresh_trip_and_keeps_the_used_one(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $released = $this->fullTrips()->sole();
        BookingTicket::query()->whereRelation('booking', 'trip_id', $released->getKey())->firstOrFail()->update(['released_at' => now()]);

        $this->seed(LocalDemoSeeder::class);
        $boarding = $this->fullTrips()->whereKeyNot($released->getKey())->sole();
        Voyage::factory()->forTrip($boarding)->create(['status' => VoyageStatus::Ready]);

        $this->seed(LocalDemoSeeder::class);

        $this->assertModelExists($released);
        $this->assertModelExists($boarding);
        $this->assertSame(2, $this->fullTrips()->count());
    }

    public function test_running_again_replaces_a_trip_whose_departure_changed(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $arrived = Voyage::query()->where('status', VoyageStatus::Underway)->sole();
        $arrived->update(['status' => VoyageStatus::Completed, 'arrived_at' => now()]);
        $undone = Voyage::query()->where('status', VoyageStatus::Ready)->has('passengers', '=', 2)->sole();
        $undone->passengers()->firstOrFail()->delete();

        $this->seed(LocalDemoSeeder::class);

        $this->assertSame(1, $undone->passengers()->count());
        $this->assertSame(VoyageStatus::Completed, $arrived->refresh()->status);
        $this->assertDatabaseCount('voyages', 8);
        $this->assertSame(11, $this->tripsOf(LocalDemoSeeder::PROGRAM_SLUG)->count());
    }

    public function test_running_again_replaces_an_empty_trip_that_got_a_booking_even_a_cancelled_one(): void
    {
        $this->freezeSecond();
        $this->seed(LocalDemoSeeder::class);
        [$booked, $stillEmpty] = Trip::query()->doesntHave('bookings')->doesntHave('voyages')->oldest('scheduled_departure_at')->get()->all();
        Booking::factory()->create(['program_id' => $booked->program_id, 'trip_id' => $booked->getKey()])->delete();
        $bookedDeparture = $booked->scheduled_departure_at;

        $this->travel(1)->hours();
        $this->seed(LocalDemoSeeder::class);

        $this->assertTrue($booked->refresh()->scheduled_departure_at->equalTo($bookedDeparture));
        $this->assertTrue($stillEmpty->refresh()->scheduled_departure_at->equalTo(now()->addHours(3)));
        $this->assertSame(10, $this->tripsOf(LocalDemoSeeder::PROGRAM_SLUG)->count());
    }

    #[DataProvider('forbiddenEnvironments')]
    public function test_refuses_to_run_outside_the_local_environment(string $environment): void
    {
        $this->app['env'] = $environment;

        try {
            (new LocalDemoSeeder)->run();
            $this->fail('The seeder ran.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString('local environment', $exception->getMessage());
        }

        $this->assertSame(0, User::query()->count() + Program::query()->count());
    }

    /**
     * @return array<string, array{string}>
     */
    public static function forbiddenEnvironments(): array
    {
        return ['production' => ['production'], 'staging' => ['staging']];
    }

    /**
     * Checks every booking, cancelled ones included, against the ticket types and the question of the program.
     */
    private function assertBookingsAreValid(): void
    {
        $types = TicketType::query()->get()->keyBy('id');
        $this->assertNotNull($types->firstWhere('title', 'Enfant')->depends_on_ticket_type_id);
        $bookings = Booking::withTrashed()->with(['bookingTickets', 'program'])->get();
        $this->assertNotEmpty($bookings);

        foreach ($bookings as $booking) {
            $quantities = $booking->bookingTickets->countBy('ticket_type_id')->all();
            TicketTypeDependencies::assertSatisfied($quantities, $types);

            foreach ($quantities as $typeId => $quantity) {
                $this->assertLessThanOrEqual($types[$typeId]->max_per_purchase ?? PHP_INT_MAX, $quantity, $booking->contact_name);
            }

            foreach ($booking->bookingTickets as $ticket) {
                $this->assertSame($booking->program->booking_questions, array_keys($ticket->custom_fields), $ticket->name);
                $this->assertNotContains('', $ticket->custom_fields, $ticket->name);
            }
        }
    }

    /**
     * @return Builder<Trip>
     */
    private function tripsOf(string $programSlug): Builder
    {
        return Trip::query()->whereRelation('program', 'slug', $programSlug);
    }

    /**
     * @return Builder<Trip>
     */
    private function fullTrips(): Builder
    {
        return $this->tripsOf(LocalDemoSeeder::PROGRAM_SLUG)->has('bookings')->doesntHave('voyages');
    }

    /**
     * @return Builder<Trip>
     */
    private function groupTrips(): Builder
    {
        return Trip::query()->whereRelation('product', 'capacity', 12);
    }
}
