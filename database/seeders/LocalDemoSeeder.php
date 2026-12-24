<?php

namespace Database\Seeders;

use App\Enums\ProgramRole;
use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Guide;
use App\Models\Product;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\WaterRoute;
use Clickbar\Magellan\Data\Geometries\LineString;
use Clickbar\Magellan\Data\Geometries\Point;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Data to try the app by hand: a staff account, its own program, a full trip leaving in 5 minutes with
 * nobody checked in, and empty trips to book online. Only touches its own records and deletes nothing.
 */
class LocalDemoSeeder extends Seeder
{
    public const string EMAIL = 'local-demo@example.com';

    public const string PASSWORD = 'local-demo';

    public const string PROGRAM_SLUG = 'essai-local';

    public const int MINUTES_BEFORE_DEPARTURE = 5;

    /**
     * One empty trip for each. They share a product, so a booking can move from one to the other.
     *
     * @var list<int>
     */
    public const array HOURS_BEFORE_EMPTY_DEPARTURES = [3, 24];

    /**
     * Ticket names by booking contact. Together they fill the boat.
     *
     * @var array<string, list<string>>
     */
    private const array BOOKINGS = [
        'Camille Essai' => ['Camille Essai', 'Charlie Essai'],
        'Alex Essai' => ['Alex Essai'],
        'Sam Essai' => ['Sam Essai'],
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

            $this->fullTrip($product, $ticketType);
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
        $capacity = count(array_merge(...array_values(self::BOOKINGS)));
        $ownedByProgram = ['program_id' => $program->getKey()];

        $boatType = BoatType::query()->updateOrCreate([...$ownedByProgram, 'name' => 'Rabaska']);
        $waterRoute = WaterRoute::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => 'Boucle'],
            [
                'trace' => LineString::make([
                    Point::makeGeodetic(45.6091, -73.6399),
                    Point::makeGeodetic(45.6095, -73.6426),
                ], srid: 4326),
                'duration_minutes' => 60,
            ],
        );
        Boat::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => 'Rabaska 1'],
            ['boat_type_id' => $boatType->getKey(), 'capacity' => $capacity],
        );
        Guide::query()->updateOrCreate([...$ownedByProgram, 'name' => 'Guide Essai']);

        return Product::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => 'Rabaska · Boucle'],
            [
                'boat_type_id' => $boatType->getKey(),
                'water_route_id' => $waterRoute->getKey(),
                'capacity' => $capacity,
            ],
        );
    }

    private function fullTrip(Product $product, TicketType $ticketType): void
    {
        $departure = now()->addMinutes(self::MINUTES_BEFORE_DEPARTURE);
        $trip = $this->untouchedTrip($product);

        if ($trip !== null) {
            $trip->update(['scheduled_departure_at' => $departure]);

            return;
        }

        $this->createBookings($this->createTrip($product, $departure), $ticketType);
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
     * The full trip of an earlier run nobody used yet. A used one stays as it is, and the run adds a new trip.
     */
    private function untouchedTrip(Product $product): ?Trip
    {
        $released = static fn (Builder $tickets): Builder => $tickets->whereNotNull('released_at');

        return Trip::query()
            ->whereBelongsTo($product)
            ->whereDoesntHave('voyages')
            ->has('bookings', '=', count(self::BOOKINGS))
            ->whereDoesntHave('bookings', static fn (Builder $bookings): Builder => $bookings
                ->whereNotIn('contact_name', array_keys(self::BOOKINGS))
                ->orWhereHas('bookingTickets', $released))
            ->first();
    }

    private function createTrip(Product $product, \DateTimeInterface $departure): Trip
    {
        return Trip::query()->create([
            'program_id' => $product->program_id,
            'product_id' => $product->getKey(),
            'scheduled_departure_at' => $departure,
        ]);
    }

    private function createBookings(Trip $trip, TicketType $ticketType): void
    {
        foreach (self::BOOKINGS as $contactName => $ticketNames) {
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
        }
    }
}
