<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * What becomes of a booking in each state when its guest, staff or its trip change it, through the real endpoints.
 */
class BookingTransitionTableTest extends TestCase
{
    use RefreshDatabase;

    private const string EMAIL = 'alex@example.com';

    private const string LINK_TOKEN = 'the-token-of-the-emailed-link';

    private const array STATES = ['active', 'on hold', 'expired', 'cancelled by its guest', 'cancelled by staff', 'cancelled with its trip', 'boarded'];

    private const string NOT_FOUND = 'refused: not found';

    private const string FULL = 'refused: This trip does not have enough remaining capacity.';

    private const string HAS_TICKETS = 'refused: This booking has tickets and cannot be deleted.';

    private const string DEAD_LINK = 'refused: This link is no longer valid.';

    private const string BLOCKED = 'refused: This booking can no longer be changed.';

    private const string CHECKED_IN = 'refused: This booking can no longer be cancelled because check-in has already started.';

    private const string RESTORE_THE_TRIP = 'refused: This booking was cancelled with the trip and cannot be restored individually.';

    private const string ACTIVE = 'active';

    private const string BY_GUEST = 'cancelled by customer';

    private const string BY_STAFF = 'cancelled by staff';

    private const string WITH_TRIP = 'cancelled with its trip';

    private const string MOVED = 'active; moved; reminders restart; BookingModifiedNotification';

    private const string CONFIRMED = 'active; BookingConfirmationNotification';

    private const string RESTORED = 'active; reminders restart; BookingModifiedNotification';

    private const string WITH_TRIP_NOW = 'cancelled with its trip; TripCancellationNotification';

    private const string MOVED_TO_CANCELLED = 'cancelled with its trip; moved; reminders restart; TripCancellationNotification; Let Alex River know: the 11:00 AM trip had been cancelled, and this booking with it.';

    private const string TELL_THEM = '; Let Alex River know: the 11:00 AM trip had been cancelled, and this booking with it.';

    private const string LEFT_ABOARD = '; Someone had already boarded with this booking on its previous trip. They stay on that manifest, without the booking.';

    /** What becomes of a booking in each of the states. */
    private const array TABLE = [
        'staff cancel' => [
            'cancelled by staff; BookingCancellationNotification',
            self::BY_STAFF,
            self::BY_STAFF,
            self::BY_GUEST,
            self::BY_STAFF,
            self::BY_STAFF,
            'cancelled by staff; Someone had already boarded with this booking. They stay on the manifest.',
        ],
        'staff restore' => [
            self::ACTIVE,
            self::CONFIRMED,
            self::CONFIRMED,
            self::RESTORED,
            self::RESTORED,
            self::WITH_TRIP.self::TELL_THEM,
            self::ACTIVE,
        ],
        'staff confirm' => [
            self::ACTIVE,
            self::CONFIRMED,
            self::CONFIRMED,
            self::BY_GUEST,
            self::BY_STAFF,
            self::WITH_TRIP.self::TELL_THEM,
            self::ACTIVE,
        ],
        'staff move' => [
            self::MOVED,
            self::MOVED,
            self::MOVED,
            self::MOVED,
            self::MOVED,
            self::MOVED,
            self::MOVED.self::LEFT_ABOARD,
        ],
        'staff move and restore' => [
            self::MOVED,
            self::MOVED,
            self::MOVED,
            self::MOVED,
            self::MOVED,
            self::RESTORE_THE_TRIP,
            self::MOVED.self::LEFT_ABOARD,
        ],
        'staff move to a full trip' => [
            self::FULL,
            self::FULL,
            self::FULL,
            self::FULL,
            self::FULL,
            self::FULL,
            self::FULL,
        ],
        'staff move to a cancelled trip' => [
            self::MOVED_TO_CANCELLED,
            self::MOVED_TO_CANCELLED,
            self::MOVED_TO_CANCELLED,
            self::MOVED_TO_CANCELLED,
            self::MOVED_TO_CANCELLED,
            self::MOVED_TO_CANCELLED,
            'cancelled with its trip; moved; reminders restart; TripCancellationNotification; Someone had already boarded with this booking on its previous trip. They stay on that manifest, without the booking.; Let Alex River know: the 11:00 AM trip had been cancelled, and this booking with it.',
        ],
        'staff delete' => [
            self::HAS_TICKETS,
            self::HAS_TICKETS,
            self::HAS_TICKETS,
            self::BY_GUEST,
            self::BY_STAFF,
            self::WITH_TRIP,
            self::HAS_TICKETS,
        ],
        'staff cancel the trip' => [
            self::WITH_TRIP_NOW,
            self::WITH_TRIP_NOW,
            self::WITH_TRIP,
            self::BY_GUEST,
            self::BY_STAFF,
            self::WITH_TRIP,
            self::WITH_TRIP_NOW,
        ],
        'staff restore the trip' => [
            self::ACTIVE,
            'unconfirmed',
            'unconfirmed',
            self::BY_GUEST,
            self::BY_STAFF,
            'active; reminders restart; BookingReactivationNotification',
            self::ACTIVE,
        ],
        'guest cancels' => [
            'cancelled by customer; BookingCancellationNotification',
            self::BY_GUEST,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::CHECKED_IN,
        ],
        'guest moves' => [
            self::MOVED,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::BLOCKED,
        ],
        'guest moves to a full trip' => [
            self::FULL,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::NOT_FOUND,
            self::BLOCKED,
        ],
        'guest confirms' => [
            self::ACTIVE,
            self::CONFIRMED,
            self::DEAD_LINK,
            self::DEAD_LINK,
            self::DEAD_LINK,
            self::DEAD_LINK,
            self::ACTIVE,
        ],
        'guest confirms from their account' => [
            self::ACTIVE,
            self::CONFIRMED,
            'refused: The time to confirm has passed and your seats were released. You can book again.',
            'refused: This booking was cancelled. You can book again.',
            'refused: This booking was cancelled. You can book again.',
            'refused: This trip was cancelled. You can book another one.',
            self::ACTIVE,
        ],
    ];

    private User $staff;

    private Trip $trip;

    private Voyage $voyage;

    private Booking $booking;

    /** @var array<string, Trip> */
    private array $otherTrips = [];

    #[DataProvider('transitions')]
    public function test_a_change_gives_the_same_result_sent_once_or_twice(string $change, string $state, string $expected): void
    {
        $this->travelTo('2026-07-01 12:00:00');
        Notification::fake();
        $this->arrange($state);

        $this->travel(1)->minutes();
        $this->assertSame($expected, $this->describe($this->send($change)));

        $row = $this->row();
        $emails = $this->emails();
        $this->travel(1)->minutes();
        $this->send($change);

        $this->assertSame($row, $this->row());
        $this->assertSame($emails, $this->emails());
    }

    /**
     * @return iterable<string, array{string, string, string}>
     */
    public static function transitions(): iterable
    {
        foreach (self::TABLE as $change => $results) {
            foreach (self::STATES as $index => $state) {
                yield "{$change}, {$state}" => [$change, $state, $results[$index]];
            }
        }
    }

    private function arrange(string $state): void
    {
        $this->staff = User::factory()->create();
        $program = Program::factory()->withOwner($this->staff)->create(['is_active' => true, 'end_date' => '2027-01-01']);
        $ticketType = TicketType::factory()->forProgram($program)->create();
        $isWithTrip = $state === 'cancelled with its trip';

        $this->trip = $this->trip($program, capacity: 4);
        $this->voyage = Voyage::factory()->forTrip($this->trip)->create([
            'status' => $isWithTrip ? VoyageStatus::Cancelled : VoyageStatus::Draft,
            'cancelled_from_status' => $isWithTrip ? VoyageStatus::Draft->value : null,
        ]);
        $this->otherTrips = [
            'open' => $this->trip($program, capacity: 4),
            'full' => $this->trip($program, capacity: 0),
            'cancelled' => $this->trip($program, capacity: 4),
        ];
        Voyage::factory()->forTrip($this->otherTrips['cancelled'])->create(['status' => VoyageStatus::Cancelled]);

        $this->booking = Booking::factory()->forTrip($this->trip)->create([
            'contact_email' => self::EMAIL,
            'contact_name' => 'Alex River',
            'early_reminder_sent_at' => now()->subHour(),
            'confirmation_expires_at' => match ($state) {
                'on hold' => now()->addMinutes(20),
                'expired' => now()->subMinutes(10),
                default => null,
            },
            'cancelled_by' => match ($state) {
                'cancelled by its guest' => BookingCancelledBy::Customer,
                'cancelled by staff', 'cancelled with its trip' => BookingCancelledBy::Staff,
                default => null,
            },
            'cancelled_by_voyage_id' => $isWithTrip ? $this->voyage->getKey() : null,
            'deleted_at' => str_starts_with($state, 'cancelled') ? now()->subMinutes(5) : null,
        ]);
        $ticket = BookingTicket::factory()->create(['booking_id' => $this->booking->getKey(), 'ticket_type_id' => $ticketType->getKey()]);
        CustomerLink::query()->create([
            'email' => self::EMAIL,
            'booking_id' => $this->booking->getKey(),
            'token_hash' => hash('sha256', self::LINK_TOKEN),
            'expires_at' => now()->addMinutes(20),
        ]);

        if ($state === 'boarded') {
            Passenger::factory()->forVoyage($this->voyage)->create([
                'booking_id' => $this->booking->getKey(),
                'booking_ticket_id' => $ticket->getKey(),
            ]);
        }
    }

    private function trip(Program $program, int $capacity): Trip
    {
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addHours(3)]);
        $trip->product->update(['capacity' => $capacity]);

        return $trip;
    }

    private function send(string $change): TestResponse
    {
        $moveTo = fn (string $trip): array => ['trip_id' => $this->otherTrips[$trip]->getKey(), 'confirmation_expires_at' => null];

        return match ($change) {
            'staff cancel' => $this->upload(['deleted_at' => '2026-07-01T12:00:30Z']),
            'staff restore' => $this->upload(['deleted_at' => null, 'confirmation_expires_at' => null]),
            'staff confirm' => $this->upload(['confirmation_expires_at' => null]),
            'staff move' => $this->upload($moveTo('open')),
            'staff move and restore' => $this->upload([...$moveTo('open'), 'deleted_at' => null]),
            'staff move to a full trip' => $this->upload($moveTo('full')),
            'staff move to a cancelled trip' => $this->upload($moveTo('cancelled')),
            'staff delete' => $this->upload(null, op: 'DELETE'),
            'staff cancel the trip' => $this->upload(['status' => 'cancelled'], $this->voyage),
            'staff restore the trip' => $this->upload(['status' => 'ready'], $this->voyage),
            'guest cancels' => $this->asGuest('DELETE'),
            'guest moves' => $this->asGuest('PATCH', '/trip', ['trip_id' => $this->otherTrips['open']->getKey()]),
            'guest moves to a full trip' => $this->asGuest('PATCH', '/trip', ['trip_id' => $this->otherTrips['full']->getKey()]),
            'guest confirms' => $this->postJson('/api/customer/link/use', ['token' => self::LINK_TOKEN]),
            'guest confirms from their account' => $this->asGuest('POST', '/confirm'),
        };
    }

    /**
     * @param  array<string, ?string>|null  $data
     */
    private function upload(?array $data, Booking|Voyage|null $row = null, string $op = 'PATCH'): TestResponse
    {
        $row ??= $this->booking;

        return $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['crud' => [
                ['op' => $op, 'type' => $row->getTable(), 'id' => $row->getKey(), 'data' => $data],
            ]])
            ->assertOk();
    }

    /**
     * @param  array<string, string>  $data
     */
    private function asGuest(string $method, string $path = '', array $data = []): TestResponse
    {
        $guest = Customer::query()->firstOrCreate(['email' => self::EMAIL], ['name' => 'Alex', 'locale' => 'en', 'email_verified_at' => now()]);
        Auth::guard('customer')->login($guest);

        return $this->json($method, "/api/customer/bookings/{$this->booking->getKey()}{$path}", $data);
    }

    /**
     * The refusal, or else the new state, what the guest is sent and what staff are warned of.
     */
    private function describe(TestResponse $response): string
    {
        $answer = json_decode((string) $response->getContent(), true);
        $errors = $answer['results'][0]['errors'] ?? $answer['errors'] ?? null;

        if ($errors !== null || $response->isNotFound()) {
            $this->assertSame([], $this->emails());

            return 'refused: '.($errors === null ? 'not found' : collect($errors)->flatten()->first());
        }

        $booking = Booking::withTrashed()->findOrFail($this->booking->getKey());

        return implode('; ', array_filter([
            match (true) {
                $booking->isCancelledWithTrip() => 'cancelled with its trip',
                $booking->trashed() => "cancelled by {$booking->cancelled_by?->value}",
                $booking->isConfirmed() => 'active',
                default => 'unconfirmed',
            },
            $booking->trip_id === $this->trip->getKey() ? null : 'moved',
            $booking->early_reminder_sent_at === null ? 'reminders restart' : null,
            ...$this->emails(),
            ...$answer['results'][0]['warnings'] ?? [],
        ]));
    }

    /**
     * @return list<string>
     */
    private function emails(): array
    {
        return array_map(
            static fn (array $sent): string => class_basename($sent['notification']),
            array_merge(...array_values(Notification::sentNotifications()[AnonymousNotifiable::class][''] ?? [])),
        );
    }

    /**
     * @return array<string, mixed>
     */
    private function row(): array
    {
        return (array) DB::table('bookings')->where('id', $this->booking->getKey())->first();
    }
}
