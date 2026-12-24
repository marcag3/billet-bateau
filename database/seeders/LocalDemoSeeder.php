<?php

namespace Database\Seeders;

use App\Enums\BookingCancelledBy;
use App\Enums\ProgramRole;
use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Guide;
use App\Models\Passenger;
use App\Models\Product;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Carbon\CarbonInterface;
use Clickbar\Magellan\Data\Geometries\LineString;
use Clickbar\Magellan\Data\Geometries\Point;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Data to try the app by hand: a staff account, its own program, a full trip leaving in 5 minutes with
 * nobody checked in, a trip in each other state, an overbooked one, and empty trips to book online.
 * Only touches its own records and deletes nothing.
 *
 * @phpstan-type DemoTrip array{minutes: int, status: VoyageStatus|null, boarded: array<string, list<string>>, notBoarded: array<string, list<string>>}
 */
class LocalDemoSeeder extends Seeder
{
    public const string EMAIL = 'local-demo@example.com';

    public const string PASSWORD = 'local-demo';

    public const string PROGRAM_SLUG = 'essai-local';

    /**
     * One empty trip for each. They share a product, so a booking can move from one to the other.
     *
     * @var list<int>
     */
    public const array HOURS_BEFORE_EMPTY_DEPARTURES = [3, 24];

    private const int CAPACITY = 4;

    private const int DURATION_MINUTES = 60;

    /**
     * Trips with bookings, given as ticket names by booking contact. A run recognizes the trips of an earlier
     * one by these contacts, so none may be on two trips. The bookings have no email address, so that nobody
     * gets an email about them.
     *
     * @var list<DemoTrip>
     */
    private const array TRIPS = [
        // Full, and nobody checked in, so without a departure.
        [
            'minutes' => 5,
            'status' => null,
            'boarded' => [],
            'notBoarded' => [
                'Camille Essai' => ['Camille Essai', 'Charlie Essai'],
                'Alex Essai' => ['Alex Essai'],
                'Sam Essai' => ['Sam Essai'],
            ],
        ],
        // Boarding, with a seat left.
        [
            'minutes' => 20,
            'status' => VoyageStatus::Ready,
            'boarded' => ['Andrée Essai' => ['Andrée Essai', 'Claude Essai']],
            'notBoarded' => ['Frédérique Essai' => ['Frédérique Essai']],
        ],
        // Overbooked: Lou confirmed too late, the seats were sold again, and staff boarded everyone anyway.
        [
            'minutes' => 40,
            'status' => VoyageStatus::Ready,
            'boarded' => [
                'Jessie Essai' => ['Jessie Essai', 'Ariel Essai', 'Robin Essai', 'Sacha Essai'],
                'Lou Essai' => ['Lou Essai'],
            ],
            'notBoarded' => [],
        ],
        // On the water, with an absent guest.
        [
            'minutes' => -20,
            'status' => VoyageStatus::Underway,
            'boarded' => ['Dominique Essai' => ['Dominique Essai', 'Yannick Essai', 'Kim Essai']],
            'notBoarded' => ['Pascale Essai' => ['Pascale Essai']],
        ],
        [
            'minutes' => -180,
            'status' => VoyageStatus::Completed,
            'boarded' => ['Maxime Essai' => ['Maxime Essai', 'Noa Essai'], 'Valérie Essai' => ['Valérie Essai']],
            'notBoarded' => [],
        ],
        // Cancelled by staff before anyone boarded.
        [
            'minutes' => 60,
            'status' => VoyageStatus::Cancelled,
            'boarded' => [],
            'notBoarded' => ['Gabrielle Essai' => ['Gabrielle Essai', 'Élie Essai'], 'Morgan Essai' => ['Morgan Essai']],
        ],
    ];

    public function run(): void
    {
        if (! app()->environment('local', 'testing')) {
            throw new RuntimeException('LocalDemoSeeder only runs in the local environment.');
        }

        $program = DB::transaction(function (): Program {
            $program = $this->program();
            $product = $this->product($program);
            $ticketType = TicketType::query()->updateOrCreate(
                ['program_id' => $program->getKey(), 'title' => 'Adulte'],
                ['price_cents' => 0, 'is_pay_what_you_can' => false, 'min_per_purchase' => 0, 'max_per_purchase' => null],
            );

            foreach (self::TRIPS as $demoTrip) {
                $this->tripWithBookings($product, $ticketType, $demoTrip);
            }

            $this->emptyTrips($product);

            return $program;
        });

        $this->showAccess($program);
    }

    private function showAccess(Program $program): void
    {
        $this->command?->info('Account: '.self::EMAIL);
        $this->command?->info('Password: LocalDemoSeeder::PASSWORD');
        $this->command?->info("Program: /programs/{$program->slug} (public), /app/programs/{$program->getKey()}/edit-context/edit (staff)");
    }

    private function program(): Program
    {
        // Hashing the password again would sign the account out of every open session.
        $user = User::query()->firstOrCreate(
            ['email' => self::EMAIL],
            ['name' => 'Essai local', 'password' => self::PASSWORD],
        );

        $program = Program::query()->updateOrCreate(
            ['slug' => self::PROGRAM_SLUG],
            [
                'name' => 'Essai local',
                'theme_color' => '#5CE1CD',
                'is_active' => true,
                'start_date' => now()->startOfYear()->toDateString(),
                'end_date' => now()->addYear()->endOfYear()->toDateString(),
            ],
        );
        $program->users()->syncWithoutDetaching([$user->getKey() => ['role' => ProgramRole::Owner->value]]);

        return $program;
    }

    private function product(Program $program): Product
    {
        $ownedByProgram = ['program_id' => $program->getKey()];

        $boatType = BoatType::query()->updateOrCreate([...$ownedByProgram, 'name' => 'Rabaska']);
        $waterRoute = WaterRoute::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => 'Boucle'],
            [
                'trace' => LineString::make([
                    Point::makeGeodetic(45.6091, -73.6399),
                    Point::makeGeodetic(45.6095, -73.6426),
                ], srid: 4326),
                'duration_minutes' => self::DURATION_MINUTES,
            ],
        );
        Boat::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => 'Rabaska 1'],
            ['boat_type_id' => $boatType->getKey(), 'capacity' => self::CAPACITY],
        );
        Guide::query()->updateOrCreate([...$ownedByProgram, 'name' => 'Guide Essai']);

        return Product::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => 'Rabaska · Boucle'],
            [
                'boat_type_id' => $boatType->getKey(),
                'water_route_id' => $waterRoute->getKey(),
                'capacity' => self::CAPACITY,
            ],
        );
    }

    /**
     * Moves the trip of an earlier run if nobody used it yet. A used one stays as it is, and the run adds a new one.
     *
     * @param  DemoTrip  $demoTrip
     */
    private function tripWithBookings(Product $product, TicketType $ticketType, array $demoTrip): void
    {
        $status = $demoTrip['status'];
        $departure = now()->addMinutes($demoTrip['minutes']);
        $trip = $this->untouchedTrip($product, $demoTrip);

        if ($trip !== null) {
            $trip->update(['scheduled_departure_at' => $departure]);

            if ($status !== null) {
                $trip->currentVoyage()?->update($this->voyageTimes($status, $departure));
            }

            return;
        }

        $trip = $this->createTrip($product, $departure);
        $voyage = $status === null ? null : $this->createVoyage($trip, $product, $status, $departure);

        foreach ([...$demoTrip['boarded'], ...$demoTrip['notBoarded']] as $contactName => $ticketNames) {
            $booking = $this->createBooking($trip, $ticketType, $contactName, $ticketNames);

            if ($voyage === null) {
                continue;
            }

            if (isset($demoTrip['boarded'][$contactName])) {
                $this->board($booking, $voyage);
            }

            if ($status === VoyageStatus::Cancelled) {
                $booking->update([
                    'cancelled_by' => BookingCancelledBy::Staff,
                    'cancelled_by_voyage_id' => $voyage->getKey(),
                ]);
                $booking->delete();
            }
        }
    }

    /**
     * Moves the trips that are still empty, and adds the missing ones. A trip with a cancelled booking
     * was used, so it stays as it is.
     */
    private function emptyTrips(Product $product): void
    {
        $trips = Trip::query()
            ->whereBelongsTo($product)
            ->whereDoesntHave('voyages')
            ->whereDoesntHave('bookings', static fn (Builder $bookings): Builder => $bookings->withTrashed())
            ->oldest('id')
            ->limit(count(self::HOURS_BEFORE_EMPTY_DEPARTURES))
            ->get();

        foreach (self::HOURS_BEFORE_EMPTY_DEPARTURES as $index => $hours) {
            $departure = now()->addHours($hours);
            $trip = $trips->get($index);

            if ($trip === null) {
                $this->createTrip($product, $departure);

                continue;
            }

            $trip->update(['scheduled_departure_at' => $departure]);
        }
    }

    /**
     * @param  DemoTrip  $demoTrip
     */
    private function untouchedTrip(Product $product, array $demoTrip): ?Trip
    {
        $status = $demoTrip['status'];
        $contactNames = array_keys([...$demoTrip['boarded'], ...$demoTrip['notBoarded']]);
        $passengersCount = count(array_merge(...array_values($demoTrip['boarded'])));

        return Trip::query()
            ->whereBelongsTo($product)
            ->whereHas('bookings', static fn (Builder $bookings): Builder => $bookings->withTrashed(), '=', count($contactNames))
            ->whereDoesntHave('bookings', static fn (Builder $bookings): Builder => $bookings
                ->withTrashed()
                ->where(static fn (Builder $used): Builder => $used
                    ->whereNotIn('contact_name', $contactNames)
                    ->orWhere('deleted_at', $status === VoyageStatus::Cancelled ? '=' : '!=', null)
                    ->orWhereHas('bookingTickets', static fn (Builder $tickets): Builder => $tickets->whereNotNull('released_at'))))
            ->has('voyages', '=', $status === null ? 0 : 1)
            ->when($status !== null, static fn (Builder $trips): Builder => $trips
                ->whereHas('voyages', static fn (Builder $voyages): Builder => $voyages
                    ->where('status', $status)
                    ->has('passengers', '=', $passengersCount)))
            ->first();
    }

    private function createTrip(Product $product, CarbonInterface $departure): Trip
    {
        return Trip::query()->create([
            'program_id' => $product->program_id,
            'product_id' => $product->getKey(),
            'scheduled_departure_at' => $departure,
        ]);
    }

    /**
     * The departure has the id of its trip, like the ones that devices create.
     */
    private function createVoyage(Trip $trip, Product $product, VoyageStatus $status, CarbonInterface $departure): Voyage
    {
        $voyage = Voyage::query()->create([
            'id' => $trip->getKey(),
            'program_id' => $trip->program_id,
            'user_id' => User::query()->where('email', self::EMAIL)->valueOrFail('id'),
            'trip_id' => $trip->getKey(),
            'water_route_id' => $product->water_route_id,
            'status' => $status,
            ...$this->voyageTimes($status, $departure),
        ]);

        if ($voyage->started_at !== null) {
            $boat = Boat::query()->where('program_id', $trip->program_id)->oldest('id')->firstOrFail();
            $guide = Guide::query()->where('program_id', $trip->program_id)->oldest('id')->firstOrFail();
            $voyage->boats()->attach($boat, ['id' => (string) Str::ulid()]);
            $voyage->guides()->attach($guide, ['id' => (string) Str::ulid()]);
        }

        return $voyage;
    }

    /**
     * @return array{started_at: CarbonInterface|null, arrived_at: CarbonInterface|null}
     */
    private function voyageTimes(VoyageStatus $status, CarbonInterface $departure): array
    {
        $hasStarted = in_array($status, [VoyageStatus::Underway, VoyageStatus::Completed], true);
        $arrival = $departure->copy()->addMinutes(self::DURATION_MINUTES);

        return [
            'started_at' => $hasStarted ? $departure : null,
            'arrived_at' => $status === VoyageStatus::Completed ? $arrival : null,
        ];
    }

    /**
     * @param  list<string>  $ticketNames
     */
    private function createBooking(Trip $trip, TicketType $ticketType, string $contactName, array $ticketNames): Booking
    {
        $booking = Booking::query()->create([
            'program_id' => $trip->program_id,
            'trip_id' => $trip->getKey(),
            'contact_name' => $contactName,
        ]);

        foreach ($ticketNames as $ticketName) {
            BookingTicket::query()->create([
                'booking_id' => $booking->getKey(),
                'ticket_type_id' => $ticketType->getKey(),
                'name' => $ticketName,
                'country' => 'CA',
                'custom_fields' => [],
            ]);
        }

        return $booking;
    }

    /**
     * Checks in the whole booking. The check-in has the id of the booking, like the ones that devices create.
     */
    private function board(Booking $booking, Voyage $voyage): void
    {
        $checkIn = CheckIn::query()->create([
            'id' => $booking->getKey(),
            'booking_id' => $booking->getKey(),
            'voyage_id' => $voyage->getKey(),
        ]);

        foreach ($booking->bookingTickets as $ticket) {
            Passenger::query()->create([
                'voyage_id' => $voyage->getKey(),
                'name' => $ticket->name,
                'booking_id' => $booking->getKey(),
                'booking_ticket_id' => $ticket->getKey(),
                'check_in_id' => $checkIn->getKey(),
            ]);
        }
    }
}
