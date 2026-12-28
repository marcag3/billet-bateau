<?php

namespace Tests\Feature;

use App\Data\PowerSync\Voyages\VoyagePatchData;
use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Booking;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Support\Voyages\VoyageLifecycle;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * What the server answers to every change of status that a device may send, for every status of the departure.
 * The other rules, such as a trip that is over, have their own tests.
 */
class PowerSyncUploadVoyageStatusTableTest extends TestCase
{
    use RefreshDatabase;

    private const string STARTED_AT = '2026-07-01T14:10:00.000Z';

    private const string ARRIVED_AT = '2026-07-01T15:10:00.000Z';

    private const string ANOTHER_TIME = '2026-07-01T14:00:00.000Z';

    /** Accepted, and nothing changes. */
    private const string DONE = 'already done';

    private const string ARRIVED = 'A completed voyage cannot be modified.';

    private const string LEFT = 'This voyage left before this change: it stays under way.';

    private const string TOO_LATE_TO_CANCEL = 'This trip cannot be cancelled after departure.';

    private const string CANCELLED_MEANWHILE = 'This voyage was cancelled meanwhile: it stays cancelled.';

    private const string CANNOT_START = 'This voyage was cancelled and cannot start. Restore it first.';

    private const string NOT_ON_WATER = 'Only an underway voyage can be marked as arrived.';

    private const string NO_START = 'A departure start time is required when marking underway.';

    private const string NO_ARRIVAL = 'An arrival time is required when marking completed.';

    private const string NOT_TO_DRAFT = 'An underway voyage cannot return to draft.';

    private const string NO_BOAT = 'At least one boat must be assigned before departure.';

    private const string ANOTHER_DEPARTURE = 'This departure was also recorded or corrected on another device, at 10:10 AM: it stays under way. If it is wrong, undo it again.';

    private const string ANOTHER_START = 'The departure time was also recorded or corrected on another device: it stays at 10:10 AM. If it is wrong, correct it again.';

    private const string ANOTHER_ARRIVAL = 'This arrival was also recorded or corrected on another device, at 11:10 AM: the trip stays completed. If it is wrong, undo it again.';

    /**
     * What a device changes, then the result for a departure that is draft, ready, underway, completed and
     * cancelled: its new status, or why the change is refused.
     */
    private const array PATCHES = [
        'another planned time' => [
            ['scheduled_departure_at' => self::ANOTHER_TIME],
            [VoyageStatus::Draft, VoyageStatus::Ready, VoyageStatus::Underway, self::ARRIVED, VoyageStatus::Cancelled],
        ],
        'another start time' => [
            ['started_at' => self::ANOTHER_TIME],
            [VoyageStatus::Draft, VoyageStatus::Ready, VoyageStatus::Underway, self::ARRIVED, VoyageStatus::Cancelled],
        ],
        'another start time, replacing the recorded one' => [
            ['started_at' => self::ANOTHER_TIME, 'replaced_started_at' => self::STARTED_AT],
            [VoyageStatus::Draft, VoyageStatus::Ready, VoyageStatus::Underway, self::ARRIVED, VoyageStatus::Cancelled],
        ],
        'another start time, replacing one that is not recorded' => [
            ['started_at' => self::ARRIVED_AT, 'replaced_started_at' => self::ANOTHER_TIME],
            [VoyageStatus::Draft, VoyageStatus::Ready, self::ANOTHER_START, self::ARRIVED, VoyageStatus::Cancelled],
        ],
        'a start time where the device saw none' => [
            ['started_at' => self::ANOTHER_TIME, 'replaced_started_at' => null],
            [VoyageStatus::Draft, VoyageStatus::Ready, self::ANOTHER_START, self::ARRIVED, VoyageStatus::Cancelled],
        ],
        'the recorded start time, replacing another one' => [
            ['started_at' => self::STARTED_AT, 'replaced_started_at' => self::ANOTHER_TIME],
            [VoyageStatus::Draft, VoyageStatus::Ready, self::DONE, self::ARRIVED, VoyageStatus::Cancelled],
        ],
        'no start time' => [
            ['started_at' => null],
            [self::DONE, self::DONE, self::NO_START, self::ARRIVED, self::CANCELLED_MEANWHILE],
        ],
        'draft' => [
            ['status' => 'draft'],
            [self::DONE, VoyageStatus::Draft, self::NOT_TO_DRAFT, self::ARRIVED, VoyageStatus::Draft],
        ],
        'ready' => [
            ['status' => 'ready'],
            [VoyageStatus::Ready, self::DONE, self::LEFT, self::ARRIVED, VoyageStatus::Ready],
        ],
        'ready, undoing the departure' => [
            ['status' => 'ready', 'started_at' => null, 'undone_started_at' => self::STARTED_AT],
            [VoyageStatus::Ready, self::DONE, VoyageStatus::Ready, self::ARRIVED, self::CANCELLED_MEANWHILE],
        ],
        'ready, undoing a departure without saying which' => [
            ['status' => 'ready', 'started_at' => null],
            [VoyageStatus::Ready, self::DONE, VoyageStatus::Ready, self::ARRIVED, self::CANCELLED_MEANWHILE],
        ],
        'ready, undoing another departure' => [
            ['status' => 'ready', 'started_at' => null, 'undone_started_at' => self::ANOTHER_TIME],
            [VoyageStatus::Ready, self::DONE, self::ANOTHER_DEPARTURE, self::ARRIVED, self::CANCELLED_MEANWHILE],
        ],
        'underway' => [
            ['status' => 'underway', 'started_at' => self::STARTED_AT],
            [VoyageStatus::Underway, VoyageStatus::Underway, self::DONE, self::ARRIVED, self::CANNOT_START],
        ],
        'underway at another time' => [
            ['status' => 'underway', 'started_at' => self::ANOTHER_TIME],
            [VoyageStatus::Underway, VoyageStatus::Underway, self::DONE, self::ARRIVED, self::CANNOT_START],
        ],
        'underway without a time' => [
            ['status' => 'underway'],
            [self::NO_START, self::NO_START, self::DONE, self::ARRIVED, self::NO_START],
        ],
        'underway, undoing the arrival' => [
            ['status' => 'underway', 'arrived_at' => null, 'undone_arrived_at' => self::ARRIVED_AT],
            [self::NO_START, self::NO_START, self::DONE, VoyageStatus::Underway, self::NO_START],
        ],
        'underway, undoing an arrival without saying which' => [
            ['status' => 'underway', 'arrived_at' => null],
            [self::NO_START, self::NO_START, self::DONE, VoyageStatus::Underway, self::NO_START],
        ],
        'underway, undoing another arrival' => [
            ['status' => 'underway', 'arrived_at' => null, 'undone_arrived_at' => self::ANOTHER_TIME],
            [self::NO_START, self::NO_START, self::DONE, self::ANOTHER_ARRIVAL, self::NO_START],
        ],
        'completed' => [
            ['status' => 'completed', 'arrived_at' => self::ARRIVED_AT],
            [self::NOT_ON_WATER, self::NOT_ON_WATER, VoyageStatus::Completed, self::ARRIVED, self::NOT_ON_WATER],
        ],
        'completed at another time' => [
            ['status' => 'completed', 'arrived_at' => self::ANOTHER_TIME],
            [self::NOT_ON_WATER, self::NOT_ON_WATER, VoyageStatus::Completed, self::ARRIVED, self::NOT_ON_WATER],
        ],
        'completed without a time' => [
            ['status' => 'completed'],
            [self::NO_ARRIVAL, self::NO_ARRIVAL, self::NO_ARRIVAL, self::ARRIVED, self::NO_ARRIVAL],
        ],
        'cancelled' => [
            ['status' => 'cancelled'],
            [VoyageStatus::Cancelled, VoyageStatus::Cancelled, self::TOO_LATE_TO_CANCEL, self::ARRIVED, self::DONE],
        ],
    ];

    /**
     * What a device sends when it creates the departure of a trip. The last result is for a trip that has none;
     * otherwise the device joins the departure of another one, without taking it back.
     */
    private const array PUTS = [
        'no status' => [
            [],
            [self::DONE, self::DONE, self::DONE, self::DONE, self::DONE, VoyageStatus::Draft],
        ],
        'draft' => [
            ['status' => 'draft'],
            [self::DONE, self::DONE, self::DONE, self::DONE, self::DONE, VoyageStatus::Draft],
        ],
        'ready' => [
            ['status' => 'ready'],
            [VoyageStatus::Ready, self::DONE, self::DONE, self::DONE, self::DONE, VoyageStatus::Ready],
        ],
        'underway' => [
            ['status' => 'underway', 'started_at' => self::STARTED_AT],
            [self::DONE, self::DONE, self::DONE, self::DONE, self::DONE, self::NO_BOAT],
        ],
        'underway without a time' => [
            ['status' => 'underway'],
            [self::DONE, self::DONE, self::DONE, self::DONE, self::DONE, self::NO_START],
        ],
        'completed' => [
            ['status' => 'completed', 'arrived_at' => self::ARRIVED_AT],
            [self::DONE, self::DONE, self::DONE, self::DONE, self::DONE, self::NOT_ON_WATER],
        ],
        'completed without a time' => [
            ['status' => 'completed'],
            [self::DONE, self::DONE, self::DONE, self::DONE, self::DONE, self::NO_ARRIVAL],
        ],
        'cancelled' => [
            ['status' => 'cancelled'],
            [VoyageStatus::Cancelled, VoyageStatus::Cancelled, self::TOO_LATE_TO_CANCEL, self::TOO_LATE_TO_CANCEL, self::DONE, VoyageStatus::Cancelled],
        ],
    ];

    /**
     * @param  array<string, ?string>  $data
     */
    #[DataProvider('changes')]
    public function test_a_change_is_applied_refused_or_already_done(
        string $op,
        array $data,
        ?VoyageStatus $status,
        VoyageStatus|string $expected,
    ): void {
        $this->travelTo('2026-07-01T16:00:00Z');
        Notification::fake();
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create(['timezone' => 'America/Toronto']);
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create(['scheduled_departure_at' => now()]);
        $booking = Booking::factory()->forTrip($trip)->create(['contact_email' => 'guest@example.com']);

        if ($status !== null) {
            $this->departure($trip, $status, $booking, $data['status'] ?? null);
        }

        $before = $this->state($trip, $booking);
        $isAccepted = $expected instanceof VoyageStatus || $expected === self::DONE;
        $newStatus = $expected instanceof VoyageStatus ? $expected : $status;
        $emails = ($newStatus === VoyageStatus::Cancelled) === ($status === VoyageStatus::Cancelled) ? 0 : 1;

        foreach (['sent once', 'sent again'] as $time) {
            $this->travel(1)->minutes();
            $response = $this->actingAs($user)->postJson('/api/powersync/upload', [
                'client_id' => 'device',
                'crud' => [['op_id' => 1, 'op' => $op, 'type' => 'voyages', 'id' => $trip->getKey(), 'data' => [
                    ...$op === 'PUT' ? ['trip_id' => $trip->getKey(), 'water_route_id' => $trip->product->water_route_id] : [],
                    ...$data,
                ]]],
            ])->assertOk();

            $this->assertSame($isAccepted ? null : $expected, collect($response->json('results.0.errors'))->flatten()->first(), $time);
            $response->assertJsonPath('results.0.status', $isAccepted ? 'applied' : 'rejected');
            $this->assertSame($newStatus, Voyage::query()->first()?->status, $time);
            $this->assertSame($newStatus === VoyageStatus::Cancelled, $booking->refresh()->trashed(), $time);
            Notification::assertCount($emails);

            $after = $this->state($trip, $booking);
            if (! $expected instanceof VoyageStatus || $time === 'sent again') {
                $this->assertSame($before, $after, $time);
            }
            $before = $after;
        }
    }

    public function test_a_departure_never_replaces_a_cancellation_saved_while_it_was_applied(): void
    {
        $trip = Trip::factory()->withWaterRoute()->create();
        $this->departure($trip, VoyageStatus::Ready);
        $voyage = $trip->currentVoyage();
        $anotherDeviceCancels = static fn () => Voyage::query()->whereKey($voyage->getKey())->update(['status' => VoyageStatus::Cancelled]);

        $this->assertThrows(
            static fn () => app(VoyageLifecycle::class)->change(
                $voyage,
                new VoyagePatchData(started_at: CarbonImmutable::parse(self::STARTED_AT), status: 'underway'),
                $anotherDeviceCancels,
            ),
            ValidationException::class,
            self::CANNOT_START,
        );
        $this->assertSame(VoyageStatus::Cancelled, $voyage->fresh()->status);
    }

    /**
     * @return iterable<string, array{string, array<string, ?string>, ?VoyageStatus, VoyageStatus|string}>
     */
    public static function changes(): iterable
    {
        foreach (['PATCH' => self::PATCHES, 'PUT' => self::PUTS] as $op => $changes) {
            foreach ($changes as $name => [$data, $results]) {
                foreach ($results as $index => $expected) {
                    $status = VoyageStatus::cases()[$index] ?? null;

                    yield sprintf('%s %s, from %s', $op, $name, $status->value ?? 'nothing') => [$op, $data, $status, $expected];
                }
            }
        }
    }

    /**
     * A device restores a trip to the status that it had before the cancellation.
     */
    private function departure(Trip $trip, VoyageStatus $status, ?Booking $booking = null, ?string $requested = null): void
    {
        $hasLeft = in_array($status, [VoyageStatus::Underway, VoyageStatus::Completed], true);
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'id' => $trip->getKey(),
            'status' => $status,
            'started_at' => $hasLeft ? self::STARTED_AT : null,
            'arrived_at' => $status === VoyageStatus::Completed ? self::ARRIVED_AT : null,
            'cancelled_from_status' => match (true) {
                $status !== VoyageStatus::Cancelled => null,
                $requested === 'draft' => 'draft',
                default => 'ready',
            },
        ]);
        $voyage->boats()->attach(
            Boat::factory()->create(['program_id' => $trip->program_id]),
            ['id' => (string) Str::ulid()],
        );

        if ($status === VoyageStatus::Cancelled) {
            $booking?->cancelledByVoyage()->associate($voyage)->save();
            $booking?->delete();
        }
    }

    /**
     * @return array{array<string, mixed>|null, array<string, mixed>}
     */
    private function state(Trip $trip, Booking $booking): array
    {
        return [
            Voyage::query()->whereBelongsTo($trip)->first()?->getRawOriginal(),
            Booking::withTrashed()->findOrFail($booking->getKey())->getRawOriginal(),
        ];
    }
}
