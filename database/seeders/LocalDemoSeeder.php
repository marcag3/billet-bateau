<?php

namespace Database\Seeders;

use App\Enums\ProgramRole;
use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Guide;
use App\Models\Passenger;
use App\Models\Product;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use App\Support\ArrivalDeadline;
use App\Support\Bookings\BookingLifecycle;
use Carbon\CarbonInterface;
use Clickbar\Magellan\Data\Geometries\LineString;
use Clickbar\Magellan\Data\Geometries\Point;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Data to try the app by hand: a staff account, a second one that only manages the first program, its own program, a full trip leaving in 5 minutes with
 * nobody checked in, a trip in each other state, an overbooked one, one of 12 seats with a large group,
 * empty trips to book online, and a template day to apply. The ticket types show a price, a maximum, a link and a free type, and the
 * program asks a question and has an address. A second, smaller program in another time zone shows what mixes
 * the data of two programs: all its names say « Paris ». Only touches its own records and deletes nothing.
 *
 * A booking boarded in part is under both `boarded` and `notBoarded`. `unconfirmed` and `cancelledByGuest`
 * list booking contacts, `released` and `ticketTypes` go by ticket name. A ticket is « Adulte » by default.
 *
 * @phpstan-type DemoTrip array{
 *     minutes: int,
 *     status: VoyageStatus|null,
 *     boarded: array<string, list<string>>,
 *     notBoarded: array<string, list<string>>,
 *     unconfirmed?: list<string>,
 *     cancelledByGuest?: list<string>,
 *     released?: list<string>,
 *     ticketTypes?: array<string, string>,
 * }
 */
class LocalDemoSeeder extends Seeder
{
    public const string EMAIL = 'local-demo@example.com';

    /** A colleague, to try the app as two people. The same password. */
    public const string SECOND_EMAIL = 'local-demo-2@example.com';

    public const string PASSWORD = 'local-demo';

    public const string PROGRAM_SLUG = 'essai-local';

    public const string SECOND_PROGRAM_SLUG = 'essai-paris';

    /**
     * One empty trip for each. They share a product, so a booking can move from one to the other.
     *
     * @var list<int>
     */
    public const array HOURS_BEFORE_EMPTY_DEPARTURES = [3, 24];

    private const int CAPACITY = 4;

    private const int GROUP_CAPACITY = 12;

    private const int DURATION_MINUTES = 60;

    private const string DEFAULT_TICKET_TYPE = 'Adulte';

    /** @var array<string, array{price_cents: int, max_per_purchase: int|null}> */
    private const array TICKET_TYPES = [
        self::DEFAULT_TICKET_TYPE => ['price_cents' => 2500, 'max_per_purchase' => null],
        'Enfant' => ['price_cents' => 0, 'max_per_purchase' => null],
        'Aîné' => ['price_cents' => 2000, 'max_per_purchase' => 2],
    ];

    /**
     * With characters that Markdown reads, for the emails, and a long part without a space, to show a text that
     * sticks out of the page.
     */
    private const array ADDRESS = [
        'line_1' => '10 rue des Essais *Est*',
        'line_2' => 'Quai_B_derriere_le_stationnement_du_marche',
        'city' => 'Québec',
        'postal_code' => 'G1K 1A1',
        'country' => 'Canada',
    ];

    private const int CHILDREN_PER_ADULT = 2;

    private const string TEMPLATE_DAY = 'Journée d’essai';

    /** @var list<string> */
    private const array TEMPLATE_DAY_DEPARTURES = ['09:00:00', '13:30:00'];

    private const string BOOKING_QUESTION = 'Savez-vous nager ?';

    private const string BOOKING_ANSWER = 'Oui';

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

    /**
     * Boarding on 12 seats, with one left: a group of ten boarded in part, with a seat given away, a booking
     * that its guest has not confirmed, and a guest who boarded with a booking cancelled online.
     * Two names are long, one of them without a space, to show a text that sticks out of the card.
     *
     * Seats are given away from 5 minutes before the departure and a booking is held until the departure at the
     * latest, so no other time shows both for longer.
     *
     * @var DemoTrip
     */
    private const array GROUP_TRIP = [
        'minutes' => ArrivalDeadline::MINUTES_BEFORE_DEPARTURE,
        'status' => VoyageStatus::Ready,
        'boarded' => [
            'Stéphane Essai' => ['Stéphane Essai', 'marieantoinette.desrochers@example.com', 'Jocelyne Essai', 'Gaby Essai', 'Jo Essai', 'Mika Essai'],
            'Joël Essai' => ['Joël Essai'],
        ],
        'notBoarded' => [
            'Stéphane Essai' => ['Loïs Essai', 'René Essai', 'Danielle Essai', 'Marie Essai'],
            'Joël Essai' => ['Aude Essai'],
            'Marie-Christine Tremblay-Desrochers' => ['Marie-Christine Tremblay-Desrochers'],
        ],
        'unconfirmed' => ['Marie-Christine Tremblay-Desrochers'],
        'cancelledByGuest' => ['Joël Essai'],
        'released' => ['Marie Essai'],
        'ticketTypes' => [
            'Jocelyne Essai' => 'Aîné',
            'Gaby Essai' => 'Enfant',
            'Jo Essai' => 'Enfant',
            'Mika Essai' => 'Enfant',
            'Loïs Essai' => 'Enfant',
            'Danielle Essai' => 'Aîné',
        ],
    ];

    private const string SECOND_TICKET_TYPE = 'Adulte Paris';

    /**
     * The only trip of the second program: a booking, nobody checked in, and seats left.
     *
     * @var DemoTrip
     */
    private const array SECOND_PROGRAM_TRIP = [
        'minutes' => 30,
        'status' => null,
        'boarded' => [],
        'notBoarded' => ['Alix Paris' => ['Alix Paris', 'Lou Paris']],
        'ticketTypes' => ['Alix Paris' => self::SECOND_TICKET_TYPE, 'Lou Paris' => self::SECOND_TICKET_TYPE],
    ];

    public function run(): void
    {
        if (! app()->environment('local', 'testing')) {
            throw new RuntimeException('LocalDemoSeeder only runs in the local environment.');
        }

        $programs = DB::transaction(function (): array {
            $user = $this->account(self::EMAIL, 'Essai local');
            $colleague = $this->account(self::SECOND_EMAIL, 'Luc Essai');
            $program = $this->mainProgram($user);
            $program->users()->syncWithoutDetaching([$colleague->getKey() => ['role' => ProgramRole::Admin->value]]);

            return [$program, $this->secondProgram($user)];
        });

        $this->showAccess($programs);
    }

    /**
     * Keeps the account of an earlier run: hashing the password again would sign it out of every open session.
     */
    private function account(string $email, string $name): User
    {
        return User::query()->firstOrCreate(['email' => $email], ['name' => $name, 'password' => self::PASSWORD]);
    }

    private function mainProgram(User $user): Program
    {
        $program = $this->program($user, self::PROGRAM_SLUG, [
            'name' => 'Essai local',
            'theme_color' => '#5CE1CD',
            'booking_questions' => [self::BOOKING_QUESTION],
            ...self::ADDRESS,
        ]);
        $product = $this->product($program, 'Rabaska', self::CAPACITY);
        $groupProduct = $this->product($program, 'Grand rabaska', self::GROUP_CAPACITY);
        Guide::query()->updateOrCreate(['program_id' => $program->getKey(), 'name' => 'Guide Essai']);

        $this->ticketTypes($program);

        foreach (self::TRIPS as $demoTrip) {
            $this->tripWithBookings($product, $demoTrip);
        }

        $this->tripWithBookings($groupProduct, self::GROUP_TRIP);
        $this->emptyTrips($product);
        $this->templateDay($product);

        return $program;
    }

    private function templateDay(Product $product): void
    {
        $templateDay = TemplateDay::query()->updateOrCreate(['program_id' => $product->program_id, 'name' => self::TEMPLATE_DAY]);

        foreach (self::TEMPLATE_DAY_DEPARTURES as $order => $time) {
            TemplateDaySlot::query()->updateOrCreate(
                ['template_day_id' => $templateDay->getKey(), 'departure_time' => $time],
                ['product_id' => $product->getKey(), 'capacity' => $product->capacity, 'sort_order' => $order],
            );
        }
    }

    private function secondProgram(User $user): Program
    {
        $program = $this->program($user, self::SECOND_PROGRAM_SLUG, [
            'name' => 'Essai Paris',
            'theme_color' => '#F2B84B',
            // Six hours ahead of the first program for most of the year, so often on another day in the evening.
            'timezone' => 'Europe/Paris',
            'booking_questions' => ['Avez-vous le mal de mer à Paris ?'],
            'line_1' => '1 quai de Paris',
            'city' => 'Paris',
            'postal_code' => '75004',
            'country' => 'France',
        ]);
        $product = $this->product($program, 'Péniche Paris', self::CAPACITY, 'Boucle Paris');
        Guide::query()->updateOrCreate(['program_id' => $program->getKey(), 'name' => 'Guide Paris']);
        TicketType::query()->updateOrCreate(
            ['program_id' => $program->getKey(), 'title' => self::SECOND_TICKET_TYPE],
            ['price_cents' => 0, 'is_pay_what_you_can' => false, 'min_per_purchase' => 0, 'max_per_purchase' => null],
        );
        $this->tripWithBookings($product, self::SECOND_PROGRAM_TRIP);

        return $program;
    }

    /**
     * @param  list<Program>  $programs
     */
    private function showAccess(array $programs): void
    {
        $this->command?->info('Accounts: '.self::EMAIL.', '.self::SECOND_EMAIL.' (first program only)');
        $this->command?->info('Password: LocalDemoSeeder::PASSWORD');

        foreach ($programs as $program) {
            $staffUrl = "/app/programs/{$program->getKey()}";
            $this->command?->info("{$program->name}: /programs/{$program->slug} (public), {$staffUrl}/edit-context/edit (staff), {$staffUrl}/control-context/control (control panel)");
        }
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function program(User $user, string $slug, array $attributes): Program
    {
        $program = Program::query()->updateOrCreate(
            ['slug' => $slug],
            [
                ...$attributes,
                'is_active' => true,
                'start_date' => now()->startOfYear()->toDateString(),
                'end_date' => now()->addYear()->endOfYear()->toDateString(),
            ],
        );
        $program->users()->syncWithoutDetaching([$user->getKey() => ['role' => ProgramRole::Owner->value]]);

        return $program;
    }

    private function ticketTypes(Program $program): void
    {
        foreach (self::TICKET_TYPES as $title => $limits) {
            TicketType::query()->updateOrCreate(
                ['program_id' => $program->getKey(), 'title' => $title],
                [
                    ...$limits,
                    'is_pay_what_you_can' => false,
                    'min_per_purchase' => 0,
                    'depends_on_ticket_type_id' => null,
                    'max_per_reference_ticket' => null,
                ],
            );
        }

        $types = TicketType::query()->where('program_id', $program->getKey());
        (clone $types)->where('title', 'Enfant')->sole()->update([
            'depends_on_ticket_type_id' => (clone $types)->where('title', self::DEFAULT_TICKET_TYPE)->sole()->getKey(),
            'max_per_reference_ticket' => self::CHILDREN_PER_ADULT,
        ]);
    }

    private function product(Program $program, string $boatTypeName, int $capacity, string $routeName = 'Boucle'): Product
    {
        $ownedByProgram = ['program_id' => $program->getKey()];

        $boatType = BoatType::query()->updateOrCreate([...$ownedByProgram, 'name' => $boatTypeName]);
        $waterRoute = WaterRoute::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => $routeName],
            [
                'trace' => LineString::make([
                    Point::makeGeodetic(45.6091, -73.6399),
                    Point::makeGeodetic(45.6095, -73.6426),
                ], srid: 4326),
                'duration_minutes' => self::DURATION_MINUTES,
                'preparation_minutes' => 15,
            ],
        );
        Boat::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => "{$boatTypeName} 1"],
            ['boat_type_id' => $boatType->getKey(), 'capacity' => $capacity],
        );

        return Product::query()->updateOrCreate(
            [...$ownedByProgram, 'name' => "{$boatTypeName} · {$routeName}"],
            [
                'boat_type_id' => $boatType->getKey(),
                'water_route_id' => $waterRoute->getKey(),
                'capacity' => $capacity,
            ],
        );
    }

    /**
     * Moves the trip of an earlier run if nobody used it yet. A used one stays as it is, and the run adds a new one.
     *
     * @param  DemoTrip  $demoTrip
     */
    private function tripWithBookings(Product $product, array $demoTrip): void
    {
        $status = $demoTrip['status'];
        $departure = now()->addMinutes($demoTrip['minutes']);
        $trip = $this->untouchedTrip($product, $demoTrip);

        if ($trip !== null) {
            $trip->update(['scheduled_departure_at' => $departure]);
            $trip->bookings()->whereNotNull('confirmation_expires_at')->update(['confirmation_expires_at' => $departure]);
            BookingTicket::query()
                ->whereRelation('booking', 'trip_id', $trip->getKey())
                ->whereNotNull('released_at')
                ->update(['released_at' => ArrivalDeadline::forDeparture($departure)]);
            $this->answerQuestions($trip);

            if ($status !== null) {
                $trip->currentVoyage()?->update($this->voyageTimes($status, $departure));
            }

            return;
        }

        $trip = $this->createTrip($product, $departure);
        $voyage = $status === null ? null : $this->createVoyage($trip, $product, $status, $departure);

        foreach ($this->ticketNamesByContact($demoTrip) as $contactName => $ticketNames) {
            $booking = $this->createBooking($trip, $demoTrip, $contactName, $ticketNames);

            if ($voyage === null) {
                continue;
            }

            if (isset($demoTrip['boarded'][$contactName])) {
                $this->board($booking, $voyage, $demoTrip['boarded'][$contactName]);
            }

            if (in_array($contactName, $demoTrip['cancelledByGuest'] ?? [], true)) {
                app(BookingLifecycle::class)->cancelByGuest($booking, 'booking', static fn () => null);
            }
        }

        if ($status === VoyageStatus::Cancelled) {
            app(BookingLifecycle::class)->cancelAllWithTrip($voyage);
        }
    }

    /**
     * An earlier version of this seeder asked no question, and staff cannot save a booking without its answer.
     */
    private function answerQuestions(Trip $trip): void
    {
        $answers = $this->answers($trip);

        BookingTicket::query()
            ->whereIn('booking_id', $trip->bookings()->withTrashed()->select('id'))
            ->get()
            ->each(static fn (BookingTicket $ticket): bool => $ticket->update([
                'custom_fields' => [...$answers, ...$ticket->custom_fields ?? []],
            ]));
    }

    /**
     * @return array<string, string> By question of the program.
     */
    private function answers(Trip $trip): array
    {
        return array_fill_keys($trip->program->booking_questions ?? [], self::BOOKING_ANSWER);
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
        $ticketNamesByContact = $this->ticketNamesByContact($demoTrip);
        $passengersCount = count(array_merge(...array_values($demoTrip['boarded'])));
        $trips = Trip::query();

        foreach ($ticketNamesByContact as $contactName => $ticketNames) {
            $isCancelled = $status === VoyageStatus::Cancelled || in_array($contactName, $demoTrip['cancelledByGuest'] ?? [], true);
            $isUnconfirmed = in_array($contactName, $demoTrip['unconfirmed'] ?? [], true);
            $releasedCount = count(array_intersect($ticketNames, $demoTrip['released'] ?? []));

            $trips->whereHas('bookings', static fn (Builder $bookings): Builder => $bookings
                ->withTrashed()
                ->where('contact_name', $contactName)
                ->where('deleted_at', $isCancelled ? '!=' : '=', null)
                ->where('confirmation_expires_at', $isUnconfirmed ? '!=' : '=', null)
                ->has('passengers', '=', count($demoTrip['boarded'][$contactName] ?? []))
                ->has('bookingTickets', '=', count($ticketNames))
                ->whereHas('bookingTickets', static fn (Builder $tickets): Builder => $tickets->whereNotNull('released_at'), '=', $releasedCount));
        }

        return $trips
            ->whereBelongsTo($product)
            ->whereHas('bookings', static fn (Builder $bookings): Builder => $bookings->withTrashed(), '=', count($ticketNamesByContact))
            ->has('voyages', '=', $status === null ? 0 : 1)
            ->when($status !== null, static fn (Builder $trips): Builder => $trips
                ->whereHas('voyages', static fn (Builder $voyages): Builder => $voyages
                    ->where('status', $status)
                    ->has('passengers', '=', $passengersCount)))
            ->first();
    }

    /**
     * @param  DemoTrip  $demoTrip
     * @return array<string, list<string>>
     */
    private function ticketNamesByContact(array $demoTrip): array
    {
        $ticketNamesByContact = $demoTrip['boarded'];

        foreach ($demoTrip['notBoarded'] as $contactName => $ticketNames) {
            $ticketNamesByContact[$contactName] = [...$ticketNamesByContact[$contactName] ?? [], ...$ticketNames];
        }

        return $ticketNamesByContact;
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
            $boat = Boat::query()->where('boat_type_id', $product->boat_type_id)->oldest('id')->firstOrFail();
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
     * @param  DemoTrip  $demoTrip
     * @param  list<string>  $ticketNames
     */
    private function createBooking(Trip $trip, array $demoTrip, string $contactName, array $ticketNames): Booking
    {
        $departure = $trip->scheduled_departure_at;
        $ticketTypeIds = TicketType::query()->where('program_id', $trip->program_id)->pluck('id', 'title');
        $booking = Booking::query()->create([
            'program_id' => $trip->program_id,
            'trip_id' => $trip->getKey(),
            'contact_name' => $contactName,
            'confirmation_expires_at' => in_array($contactName, $demoTrip['unconfirmed'] ?? [], true) ? $departure : null,
        ]);

        foreach ($ticketNames as $ticketName) {
            BookingTicket::query()->create([
                'booking_id' => $booking->getKey(),
                'ticket_type_id' => $ticketTypeIds[$demoTrip['ticketTypes'][$ticketName] ?? self::DEFAULT_TICKET_TYPE],
                'name' => $ticketName,
                'country' => 'CA',
                'custom_fields' => $this->answers($trip),
                'released_at' => in_array($ticketName, $demoTrip['released'] ?? [], true) ? ArrivalDeadline::forDeparture($departure) : null,
            ]);
        }

        return $booking;
    }

    /**
     * Boards the guests of these tickets of the booking.
     *
     * @param  list<string>  $ticketNames
     */
    private function board(Booking $booking, Voyage $voyage, array $ticketNames): void
    {
        foreach ($booking->bookingTickets->whereIn('name', $ticketNames) as $ticket) {
            Passenger::query()->create([
                'voyage_id' => $voyage->getKey(),
                'name' => $ticket->name,
                'booking_id' => $booking->getKey(),
                'booking_ticket_id' => $ticket->getKey(),
            ]);
        }
    }
}
