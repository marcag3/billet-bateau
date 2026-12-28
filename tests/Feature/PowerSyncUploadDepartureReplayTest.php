<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Guide;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Yaml\Yaml;
use Tests\Support\NumbersUploads;
use Tests\TestCase;

/**
 * A device sends its departure, or the rest of what it did on it, after another device deleted it. What the server had
 * received stays deleted, and what is new brings the departure back when someone boarded or the boat left.
 */
class PowerSyncUploadDepartureReplayTest extends TestCase
{
    use NumbersUploads;
    use RefreshDatabase;

    private const string STARTED_AT = '2026-07-01T14:00:00.123Z';

    private User $staff;

    private Trip $trip;

    private Booking $booking;

    private BookingTicket $ticket;

    private Boat $boat;

    private Guide $guide;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->staff = User::factory()->create();
        $program = Program::factory()->withOwner($this->staff)->create();
        $this->trip = $this->tripOf($program);
        $this->booking = Booking::factory()->forTrip($this->trip)->create(['contact_email' => 'guest@example.com']);
        $this->ticket = BookingTicket::factory()->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($program)->create()->getKey(),
        ]);
        $this->boat = Boat::factory()->create(['program_id' => $program->getKey()]);
        $this->guide = Guide::factory()->create(['program_id' => $program->getKey()]);
    }

    #[DataProvider('waysToSendADeparture')]
    public function test_a_deleted_departure_stays_deleted_with_all_that_was_on_it_when_it_is_sent_again(bool $hasIdOfTrip, bool $isSplit): void
    {
        $voyageId = $hasIdOfTrip ? $this->trip->getKey() : (string) Str::ulid();
        $creation = [$this->creation($voyageId)];
        $rest = [...$this->crew($voyageId), ...$this->boarding($voyageId)];
        $batches = $isSplit ? [$creation, $rest] : [[...$creation, ...$rest]];
        $this->uploadWithoutNotice(...$batches);
        $this->deleteDeparture();

        $this->uploadWithoutNotice(...$batches, ...$batches);

        $this->assertNoDeparture();
    }

    /**
     * @return array<string, array{bool, bool}>
     */
    public static function waysToSendADeparture(): array
    {
        return [
            'one batch' => [true, false],
            'two batches' => [true, true],
            'with an id of its own' => [false, false],
        ];
    }

    public function test_a_joined_departure_stays_deleted_when_the_device_that_joined_it_sends_its_own_again(): void
    {
        $ownId = (string) Str::ulid();
        $joining = [$this->creation($ownId), ...$this->boarding($ownId)];
        $this->uploadWithoutNotice([$this->creation()], $joining);
        $this->deleteDeparture();

        $this->uploadWithoutNotice($joining);

        $this->assertNoDeparture();
    }

    public function test_a_departure_created_again_on_purpose_takes_guests_and_stays_when_the_old_one_is_sent_again(): void
    {
        $old = [$this->creation(), ...$this->crew(), ...$this->boarding()];
        $new = [$this->creation(), ...$this->boarding()];
        $this->uploadWithoutNotice($old);
        $this->deleteDeparture();

        foreach ([$new, $old, $new] as $crud) {
            $this->uploadWithoutNotice($crud);

            $this->assertOnlyOnBoard($new[1]['id']);
            $this->assertDatabaseEmpty('voyage_boat');
        }
    }

    /**
     * @param  list<string>  $appliedTypes
     */
    #[DataProvider('partsAppliedBeforeAFailure')]
    public function test_a_guest_whose_boarding_never_arrived_brings_the_deleted_departure_back(array $appliedTypes, bool $isSplit): void
    {
        $crud = [$this->creation(), ...$this->crew(), ...$this->boarding()];
        $this->uploadWithoutNotice($this->only($crud, $appliedTypes));
        $this->deleteDeparture();

        $this->uploadWithoutNotice(...($isSplit ? [array_slice($crud, 0, 3), array_slice($crud, 3)] : [$crud]));

        $this->assertOnlyOnBoard($crud[3]['id']);
        $this->assertSame(VoyageStatus::Ready, Voyage::query()->sole()->status);
    }

    /**
     * @return array<string, array{list<string>, bool}>
     */
    public static function partsAppliedBeforeAFailure(): array
    {
        return [
            'departure' => [['voyages'], false],
            'guest in the next batch' => [['voyages', 'voyage_boat', 'voyage_guide'], true],
        ];
    }

    public function test_a_check_in_without_its_guest_from_an_app_not_updated_leaves_the_departure_deleted(): void
    {
        $crud = [$this->creation(), $this->entry('PUT', 'check_ins', $this->booking->getKey(), [
            'booking_id' => $this->booking->getKey(),
            'voyage_id' => $this->trip->getKey(),
        ])];
        $this->uploadWithoutNotice([$crud[0]]);
        $this->deleteDeparture();

        $this->upload($crud)->assertJsonPath('results.*.status', ['applied', 'rejected']);
        $this->upload([$crud[1]])->assertJsonPath('results.*.status', ['rejected']);

        $this->assertNoDeparture();
    }

    public function test_a_guest_whose_boarding_never_arrived_joins_the_departure_created_since(): void
    {
        $ownId = (string) Str::ulid();
        $old = [$this->creation($ownId), ...$this->boarding($ownId)];
        $this->uploadWithoutNotice([$old[0]]);
        $this->deleteDeparture();
        $this->uploadWithoutNotice([$this->creation()]);

        $this->uploadWithoutNotice([$old[1]]);

        $this->assertOnlyOnBoard($old[1]['id']);
        $this->assertSame($this->trip->getKey(), Voyage::query()->sole()->getKey());
    }

    /**
     * Two devices create the departure of a trip under an id of their own, as the id of the trip is taken by a departure
     * that staff moved to another trip.
     */
    public function test_a_guest_of_a_joined_departure_boards_the_one_created_since_that_one_was_deleted(): void
    {
        [$firstId, $joinedId, $newId] = [(string) Str::ulid(), (string) Str::ulid(), (string) Str::ulid()];
        $this->uploadWithoutNotice([$this->creation($firstId)], [$this->creation($joinedId)]);
        $this->deleteDeparture();
        $this->uploadWithoutNotice([$this->creation($newId)]);
        $boarding = $this->boarding($joinedId);

        $this->uploadWithoutNotice($boarding);

        $this->assertOnlyOnBoard($boarding[0]['id']);
        $this->assertSame($newId, Voyage::query()->sole()->getKey());
    }

    /**
     * @param  bool  $isOfOldTrip  Whether the late guest joined the departure on the trip that it left, or on its new one.
     */
    #[DataProvider('tripsOfAMovedDeparture')]
    public function test_a_guest_of_a_departure_moved_to_another_trip_then_deleted_boards_their_own_trip(bool $isOfOldTrip): void
    {
        [$oldTrip, $newTrip] = [$this->trip, $this->tripOf($this->trip->program)];
        $movedId = $isOfOldTrip ? (string) Str::ulid() : $oldTrip->getKey();
        $joining = function (Trip $trip): array {
            $this->trip = $trip;

            return [$this->creation()];
        };
        $this->uploadWithoutNotice([$this->creation($movedId)]);

        if ($isOfOldTrip) {
            $this->uploadWithoutNotice($joining($oldTrip));
        }

        $this->uploadWithoutNotice([$this->entry('PATCH', 'voyages', $movedId, ['trip_id' => $newTrip->getKey()])]);

        if (! $isOfOldTrip) {
            $this->uploadWithoutNotice($joining($newTrip));
        }

        $this->deleteDeparture();
        $this->uploadWithoutNotice($joining($oldTrip));
        $guestTrip = $isOfOldTrip ? $oldTrip : $newTrip;

        $this->uploadWithoutNotice([$this->entry('PUT', 'passengers', (string) Str::ulid(), ['voyage_id' => $guestTrip->getKey(), 'name' => 'Luc Roy'])]);

        $this->assertSame($guestTrip->getKey(), Passenger::query()->sole()->voyage->trip_id);
        $this->assertSame($isOfOldTrip ? 1 : 2, Voyage::query()->count());
    }

    /**
     * @return array<string, array{bool}>
     */
    public static function tripsOfAMovedDeparture(): array
    {
        return ['the trip that it left' => [true], 'its new trip' => [false]];
    }

    public function test_a_start_brings_back_the_boat_of_a_departure_moved_to_another_trip_then_deleted(): void
    {
        [$oldTrip, $newTrip] = [$this->trip, $this->tripOf($this->trip->program)];
        $this->uploadWithoutNotice(
            [$this->creation()],
            [$this->entry('PATCH', 'voyages', $oldTrip->getKey(), ['trip_id' => $newTrip->getKey()])],
        );
        $this->trip = $newTrip;
        $joining = [$this->creation(), ...$this->crew()];
        $this->uploadWithoutNotice($joining);
        $this->deleteDeparture();
        $this->trip = $oldTrip;
        $this->uploadWithoutNotice([$this->creation()]);
        $this->trip = $newTrip;

        $this->uploadWithoutNotice([...$joining, $this->start()]);

        $this->assertSame([$this->boat->getKey()], $newTrip->currentVoyage()->boats->modelKeys());
        $this->assertEmpty($oldTrip->currentVoyage()->boats);
    }

    public function test_a_refused_creation_says_on_which_route_a_deleted_departure_comes_back(): void
    {
        $this->uploadWithoutNotice([$this->creation()]);
        $this->deleteDeparture();
        $route = $this->tripOf($this->trip->program)->product->water_route_id;
        $creation = $this->creation();
        $creation['data']['water_route_id'] = $route;
        $foreignBoat = $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), [
            'voyage_id' => $this->trip->getKey(), 'boat_id' => Boat::factory()->create()->getKey(),
        ]);
        $this->upload([[...$creation, 'tx_id' => 1], [...$foreignBoat, 'tx_id' => 1]])
            ->assertJsonPath('results.*.status', ['rejected', 'rejected']);
        $this->assertNoDeparture();

        $this->uploadWithoutNotice($this->boarding());

        $this->assertSame($route, Voyage::query()->sole()->water_route_id);
    }

    /**
     * @param  list<string>  $appliedTypes
     */
    #[DataProvider('partsAppliedBeforeAStart')]
    public function test_a_trip_that_left_brings_its_deleted_departure_back_with_its_boat_and_guide(array $appliedTypes): void
    {
        $crud = [$this->creation(), ...$this->crew(), $this->start()];
        $this->uploadWithoutNotice($this->only(array_slice($crud, 0, 3), $appliedTypes));
        $this->deleteDeparture();

        $this->uploadWithoutNotice($crud, $crud);

        $voyage = Voyage::query()->sole();
        $this->assertSame(VoyageStatus::Underway, $voyage->status);
        $this->assertSame([$this->boat->getKey()], $voyage->boats->modelKeys());
        $this->assertSame([$this->guide->getKey()], $voyage->guides->modelKeys());
    }

    /**
     * @return array<string, array{list<string>}>
     */
    public static function partsAppliedBeforeAStart(): array
    {
        return [
            'departure' => [['voyages']],
            'departure, boat and guide' => [['voyages', 'voyage_boat', 'voyage_guide']],
        ];
    }

    public function test_a_boat_taken_off_before_the_departure_was_deleted_stays_off_when_the_trip_left(): void
    {
        [$takenOff, $guide] = $this->crew();
        $otherBoat = Boat::factory()->create(['program_id' => $this->trip->program_id]);
        $crud = [
            $this->creation(),
            $takenOff,
            $guide,
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'boat_id' => $otherBoat->getKey()]),
            $this->start(),
        ];
        $this->uploadWithoutNotice(array_slice($crud, 0, 4), [$this->entry('DELETE', 'voyage_boat', $takenOff['id'])]);
        $this->deleteDeparture();

        $this->uploadWithoutNotice($crud, $crud);

        $voyage = Voyage::query()->sole();
        $this->assertSame([$otherBoat->getKey()], $voyage->boats->modelKeys());
        $this->assertSame([$this->guide->getKey()], $voyage->guides->modelKeys());
    }

    public function test_a_device_can_still_delete_the_departure_that_its_guest_brought_back(): void
    {
        $crud = [$this->creation(), ...$this->boarding()];
        $this->uploadWithoutNotice([$crud[0]]);
        $this->deleteDeparture();

        $this->uploadWithoutNotice([...$crud, $this->entry('DELETE', 'voyages', $this->trip->getKey(), ['seen_passenger_ids' => [$crud[1]['id']]])]);

        $this->assertNoDeparture();
    }

    #[DataProvider('momentsToTakeTheOnlyBoatOff')]
    public function test_a_trip_that_left_stays_deleted_when_staff_had_taken_its_only_boat_off(bool $isBeforeTheDeletion): void
    {
        $crud = [$this->creation(), ...$this->crew()];
        $takenOff = $this->entry('DELETE', 'voyage_boat', $crud[1]['id']);
        $this->uploadWithoutNotice($crud, $isBeforeTheDeletion ? [$takenOff] : []);
        $this->deleteDeparture();

        $this->upload([...$crud, $takenOff, $this->start()])
            ->assertJsonPath('results.*.status', [...array_fill(0, 4, 'applied'), 'rejected'])
            ->assertJsonPath('results.4.errors.voyage', ['At least one boat must be assigned before departure.']);

        $this->assertNoDeparture();
    }

    /**
     * @return array<string, array{bool}>
     */
    public static function momentsToTakeTheOnlyBoatOff(): array
    {
        return ['before the deletion' => [true], 'offline, on a departure already deleted' => [false]];
    }

    public function test_a_departure_created_again_on_purpose_keeps_nothing_of_the_deleted_one(): void
    {
        $old = [$this->creation(), ...$this->crew()];
        $this->uploadWithoutNotice($old, [
            $this->start(),
            $this->entry('PATCH', 'voyages', $this->trip->getKey(), ['scheduled_departure_at' => self::STARTED_AT]),
            $this->undoStart(),
        ]);
        Voyage::query()->sole()->update(['started_at' => now(), 'cancellation_reason' => 'Wind']);
        $this->deleteDeparture();
        $new = $this->creation(status: 'draft');

        $this->uploadWithoutNotice([$new]);

        $voyage = Voyage::query()->sole();
        $this->assertSame([null, null, null, null, null], array_values($voyage->only([
            'scheduled_departure_at', 'started_at', 'arrived_at', 'cancelled_from_status', 'cancellation_reason',
        ])));
        $this->assertSame([VoyageStatus::Draft, $new['data']['creation_id']], [$voyage->status, $voyage->creation_id]);
        $this->assertDatabaseEmpty('voyage_boat');
        $this->assertDatabaseEmpty('voyage_guide');

        // Its boats and guides are those of another departure now, even once this one is deleted too.
        $this->deleteDeparture();
        $this->upload([...$old, $this->start()])->assertJsonPath('results.3.status', 'rejected');
        $this->assertNoDeparture();
    }

    /**
     * The app offers these deletions, since nothing that it shows uses the row any more.
     */
    #[DataProvider('rowsOfADeletedDeparture')]
    public function test_what_only_a_deleted_departure_used_can_be_deleted(string $type, bool $isDepartureLost): void
    {
        $crud = [$this->creation(), ...$this->crew()];
        $this->uploadWithoutNotice($crud);
        $this->deleteDeparture();
        $this->ticket->delete();
        $this->booking->forceDelete();
        $id = match ($type) {
            'water_routes' => $this->trip->product->water_route_id,
            'trips' => $this->trip->getKey(),
            'boats' => $this->boat->getKey(),
            'guides' => $this->guide->getKey(),
        };

        $this->uploadWithoutNotice([$this->entry('DELETE', $type, $id)]);

        $this->assertDatabaseMissing($type, ['id' => $id]);
        $this->assertDatabaseCount('voyages', $isDepartureLost ? 0 : 1);
        $this->upload([$this->entry('PUT', 'passengers', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'name' => 'Luc Roy'])])
            ->assertJsonPath('results.0.status', $isDepartureLost ? 'rejected' : 'applied');
    }

    /**
     * @return array<string, array{string, bool}>
     */
    public static function rowsOfADeletedDeparture(): array
    {
        return [
            'route' => ['water_routes', true],
            'trip' => ['trips', true],
            'boat' => ['boats', false],
            'guide' => ['guides', false],
        ];
    }

    public function test_a_deleted_departure_is_absent_from_what_staff_and_guests_see(): void
    {
        $this->uploadWithoutNotice([$this->creation(), ...$this->crew()]);
        $duplicate = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
        $this->assertSame(['voyages' => 2, 'voyage_boat' => 1, 'voyage_guide' => 1], $this->countSynced());
        $this->assertFalse($this->trip->isPubliclyBookable());
        $this->booking->forceFill(['cancelled_by_voyage_id' => $this->trip->getKey()])->save();

        $this->uploadWithoutNotice([$this->deletion()], [$this->deletion($duplicate->getKey())]);

        $this->assertSame(['voyages' => 0, 'voyage_boat' => 0, 'voyage_guide' => 0], $this->countSynced());
        $this->assertNull($this->trip->currentVoyage());
        $this->assertTrue($this->trip->isPubliclyBookable());
        $this->assertSame(1, Trip::query()->publiclyBookable()->count());
        $this->assertNull($this->booking->refresh()->cancelled_by_voyage_id);
        $this->assertEmpty($this->boat->voyages);
        $this->assertEmpty($this->guide->voyages);
        $this->artisan('voyages:duplicates')->expectsOutput('Every trip has at most one departure.');
    }

    /**
     * The rows that the queries of PowerSync find for the program.
     *
     * @return array<string, int>
     */
    private function countSynced(): array
    {
        $config = Yaml::parseFile(base_path('deploy/config/powersync/sync-config.yaml'));
        $counts = [];

        foreach (['voyages', 'voyage_boat', 'voyage_guide'] as $table) {
            $query = array_find($config['streams']['program_scope']['queries'], static fn (string $query): bool => str_contains($query, "FROM {$table}\n"));
            $counts[$table] = count(DB::select(str_replace('IN opened_program_id', '= ?', $query), [$this->trip->program_id]));
        }

        return $counts;
    }

    public function test_a_guest_alone_brings_the_departure_back_without_the_boat_and_guide_deleted_with_it(): void
    {
        $crud = [$this->creation(), ...$this->crew(), ...$this->boarding()];
        $this->uploadWithoutNotice(array_slice($crud, 0, 3));
        $this->deleteDeparture();

        $this->uploadWithoutNotice($crud);

        $this->assertOnlyOnBoard($crud[3]['id']);
        $this->assertDatabaseEmpty('voyage_boat');
        $this->assertDatabaseEmpty('voyage_guide');
    }

    /**
     * Another device boarded the same guest, and staff took them off with every boarding that the server had.
     */
    #[DataProvider('secondBoardings')]
    public function test_a_guest_taken_off_with_the_departure_comes_back_only_for_a_boarding_that_staff_never_saw(bool $isBoardingSynced, bool $isCreatedByBoth): void
    {
        $second = [...($isCreatedByBoth ? [$this->creation()] : []), ...$this->boarding()];
        $this->uploadWithoutNotice([$this->creation(), ...$this->boarding()], ...($isBoardingSynced ? [$second] : []));
        $this->deleteDeparture();

        foreach (range(1, 2) as $_) {
            $this->uploadWithoutNotice($second);

            $isBoardingSynced ? $this->assertNoDeparture() : $this->assertOnlyOnBoard(array_last($second)['id']);
        }
    }

    /**
     * @return array<string, array{bool, bool}>
     */
    public static function secondBoardings(): array
    {
        return [
            'applied without an answer' => [true, false],
            'applied without an answer, with the departure' => [true, true],
            'never applied' => [false, false],
            'never applied, with the departure' => [false, true],
        ];
    }

    public function test_a_start_sent_after_its_departure_was_deleted_is_refused_because_the_departure_is_gone(): void
    {
        $this->uploadWithoutNotice([$this->creation(), ...$this->crew()]);
        $this->deleteDeparture();

        $this->upload([$this->start()])->assertJsonPath('results.0.errors.row', [
            'This item was not found on the server. It may have been deleted.',
        ]);

        $this->assertNoDeparture();
    }

    public function test_a_departure_undone_then_deleted_stays_deleted_when_its_start_is_sent_again(): void
    {
        $crud = [$this->creation(), ...$this->crew(), ...$this->boarding(), $this->start()];
        $undo = $this->undoStart();
        $this->uploadWithoutNotice($crud, [$undo]);
        $this->deleteDeparture();

        $this->uploadWithoutNotice($crud, [...$crud, $undo]);

        $this->assertNoDeparture();
    }

    public function test_a_trip_restored_on_another_device_stays_restored_when_its_cancellation_is_sent_again(): void
    {
        $cancellation = [$this->creation(status: 'cancelled')];
        $this->uploadWithoutNotice($cancellation, [$this->restoration()]);
        Notification::fake();

        $this->uploadWithoutNotice($cancellation);

        $this->assertNoDeparture();
        $this->assertNotSoftDeleted($this->booking);
        Notification::assertNothingSent();
    }

    public function test_a_trip_cancelled_and_restored_in_one_batch_emails_nobody_when_it_is_sent_again(): void
    {
        $crud = [$this->creation(status: 'cancelled'), $this->restoration()];
        $this->uploadWithoutNotice($crud);
        Notification::fake();

        $this->uploadWithoutNotice($crud);

        $this->assertNoDeparture();
        $this->assertNotSoftDeleted($this->booking);
        Notification::assertNothingSent();
    }

    public function test_guests_boarded_offline_after_the_trip_was_cancelled_then_restored_are_on_the_manifest(): void
    {
        $crud = [$this->creation(status: 'cancelled'), $this->restoration(), ...$this->boarding()];

        foreach (range(1, 2) as $_) {
            $this->uploadWithoutNotice($crud);

            $this->assertOnlyOnBoard($crud[2]['id']);
            $this->assertNotSoftDeleted($this->booking);
        }
    }

    public function test_a_cancellation_sent_again_leaves_a_departure_with_guests_that_was_restored_since(): void
    {
        $boarding = [$this->creation(), ...$this->boarding()];
        $cancellation = $this->creation(status: 'cancelled');
        $this->uploadWithoutNotice($boarding);
        $answer = $this->upload([$cancellation])->json();
        $this->uploadWithoutNotice([$this->entry('PATCH', 'voyages', $this->trip->getKey(), ['status' => 'ready'])]);
        Notification::fake();

        $this->assertSame($answer, $this->upload([$cancellation])->json());

        $this->assertOnlyOnBoard($boarding[1]['id']);
        $this->assertSame(VoyageStatus::Ready, Voyage::query()->sole()->status);
        Notification::assertNothingSent();
    }

    /**
     * @param  int  $firstSent  Where the batch starts: the first creation may have left in the one before.
     */
    #[DataProvider('startsOfTheBatch')]
    public function test_a_departure_deleted_then_created_again_on_one_device_is_there_once_with_its_guest(int $firstSent): void
    {
        $first = $this->boarding();
        $second = $this->boarding();
        $crud = [
            $this->creation(),
            ...$first,
            $this->entry('DELETE', 'passengers', $first[0]['id']),
            $this->deletion(),
            $this->creation(),
            ...$second,
        ];
        $this->uploadWithoutNotice($crud);

        foreach (range(1, 2) as $_) {
            $this->uploadWithoutNotice(array_slice($crud, $firstSent));

            $this->assertOnlyOnBoard($second[0]['id']);
        }
    }

    /**
     * @return array<string, array{int}>
     */
    public static function startsOfTheBatch(): array
    {
        return ['whole batch' => [0], 'from the deletion' => [3]];
    }

    public function test_a_departure_deleted_by_its_device_stays_deleted_when_both_are_sent_again(): void
    {
        $crud = [$this->creation(), $this->deletion()];

        $this->uploadWithoutNotice($crud, $crud);

        $this->assertNoDeparture();
    }

    public function test_a_deletion_sent_again_leaves_the_departure_that_another_device_created_since(): void
    {
        $crud = [$this->creation(), $this->deletion()];
        $this->uploadWithoutNotice($crud, [$this->creation(), ...$this->crew()]);

        $this->uploadWithoutNotice($crud);

        $this->assertSame([$this->boat->getKey()], Voyage::query()->sole()->boats->modelKeys());
    }

    public function test_a_device_that_deletes_the_departure_it_created_keeps_the_guests_of_the_others(): void
    {
        $creation = $this->creation();
        $boarding = $this->boarding();
        $this->uploadWithoutNotice([$creation], $boarding);

        $this->uploadWithoutNotice([$creation, $this->deletion()]);

        $this->assertOnlyOnBoard($boarding[0]['id']);
    }

    public function test_a_departure_whose_creation_has_no_id_of_its_own_stays_deleted_too(): void
    {
        $creation = $this->creation();
        unset($creation['data']['creation_id']);
        $crud = [$creation, ...$this->boarding()];
        $this->uploadWithoutNotice($crud);
        $this->deleteDeparture();

        $this->uploadWithoutNotice($crud);

        $this->assertNoDeparture();
    }

    public function test_someone_who_left_the_program_gets_the_same_answer_for_a_deleted_departure_as_for_an_unknown_one(): void
    {
        $crud = fn (): array => [$this->creation(), ...$this->crew(), ...$this->boarding(), $this->start()];
        $deleted = $crud();
        $this->uploadWithoutNotice([$deleted[0]]);
        $this->deleteDeparture();
        $this->trip->program->users()->detach($this->staff);

        // The creation was received before.
        $errors = array_slice($this->upload($deleted)->assertJsonPath('results.*.status', ['applied', ...array_fill(0, 4, 'rejected')])->json('results.*.errors'), 1);
        Voyage::onlyTrashed()->sole()->forceDelete();

        $this->assertSame(array_slice($this->upload($crud())->json('results.*.errors'), 1), $errors);
        $this->assertNoDeparture();
    }

    public function test_an_id_of_creation_used_by_another_program_does_not_hide_a_departure(): void
    {
        $creation = $this->creation();
        $this->uploadWithoutNotice([$creation]);
        $this->deleteDeparture();
        $otherStaff = User::factory()->create();
        $otherTrip = $this->tripOf(Program::factory()->withOwner($otherStaff)->create());

        $this->staff = $otherStaff;
        $this->trip = $otherTrip;
        $this->uploadWithoutNotice([$this->creation(creationId: $creation['data']['creation_id'])]);

        $this->assertSame($otherTrip->getKey(), Voyage::query()->sole()->getKey());
    }

    #[DataProvider('invalidCreationIds')]
    public function test_an_invalid_id_of_creation_is_refused(mixed $creationId): void
    {
        $creation = $this->creation();
        $creation['data']['creation_id'] = $creationId;

        $this->upload([$creation])->assertJsonPath('results.0.status', 'rejected');

        $this->assertNoDeparture();
    }

    /**
     * @return array<string, array{mixed}>
     */
    public static function invalidCreationIds(): array
    {
        return ['text' => ['not-a-ulid'], 'number' => [12], 'list' => [['01ARZ3NDEKTSV4RRFFQ69G5FAV']]];
    }

    private function assertNoDeparture(): void
    {
        foreach (['voyages', 'voyage_boat', 'voyage_guide'] as $table) {
            $this->assertDatabaseMissing($table, ['deleted_at' => null]);
        }

        $this->assertDatabaseEmpty('passengers');
    }

    private function assertOnlyOnBoard(string $passengerId): void
    {
        $passenger = Passenger::query()->sole();
        $this->assertSame($passengerId, $passenger->getKey());
        $this->assertSame(Voyage::query()->sole()->getKey(), $passenger->voyage_id);
        $this->assertSame($this->booking->getKey(), $passenger->booking_id);
    }

    private function tripOf(Program $program): Trip
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->update(['capacity' => 10]);

        return $trip;
    }

    /**
     * Another device takes the guests off, then deletes the departure.
     */
    private function deleteDeparture(): void
    {
        $voyage = Voyage::query()->sole();
        $this->uploadWithoutNotice([
            ...$voyage->passengers->map(fn (Passenger $passenger): array => $this->entry('DELETE', 'passengers', $passenger->getKey())),
            $this->deletion($voyage->getKey()),
        ]);
        $this->assertNoDeparture();
    }

    /**
     * @return array<string, mixed>
     */
    private function creation(?string $voyageId = null, string $status = 'ready', ?string $creationId = null): array
    {
        return $this->entry('PUT', 'voyages', $voyageId ?? $this->trip->getKey(), [
            'program_id' => $this->trip->program_id,
            'trip_id' => $this->trip->getKey(),
            'water_route_id' => $this->trip->product->water_route_id,
            'status' => $status,
            'creation_id' => $creationId ?? (string) Str::ulid(),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function deletion(?string $voyageId = null): array
    {
        return $this->entry('DELETE', 'voyages', $voyageId ?? $this->trip->getKey());
    }

    /**
     * What the app sends when staff restore a trip that they cancelled before it had a departure.
     *
     * @return array<string, mixed>
     */
    private function restoration(): array
    {
        return $this->entry('PATCH', 'voyages', $this->trip->getKey(), ['status' => 'draft', 'cancellation_reason' => null]);
    }

    /**
     * @return array{array<string, mixed>, array<string, mixed>}
     */
    private function crew(?string $voyageId = null): array
    {
        $voyageId ??= $this->trip->getKey();

        return [
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), ['voyage_id' => $voyageId, 'boat_id' => $this->boat->getKey()]),
            $this->entry('PUT', 'voyage_guide', (string) Str::ulid(), ['voyage_id' => $voyageId, 'guide_id' => $this->guide->getKey()]),
        ];
    }

    /**
     * @return array{array<string, mixed>}
     */
    private function boarding(?string $voyageId = null): array
    {
        $voyageId ??= $this->trip->getKey();
        $bookingId = $this->booking->getKey();

        return [
            $this->entry('PUT', 'passengers', (string) Str::ulid(), [
                'voyage_id' => $voyageId,
                'name' => 'Marie Tremblay',
                'booking_id' => $bookingId,
                'booking_ticket_id' => $this->ticket->getKey(),
            ]),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function start(): array
    {
        return $this->entry('PATCH', 'voyages', $this->trip->getKey(), ['status' => 'underway', 'started_at' => self::STARTED_AT]);
    }

    /**
     * @return array<string, mixed>
     */
    private function undoStart(): array
    {
        return $this->entry('PATCH', 'voyages', $this->trip->getKey(), [
            'status' => 'ready',
            'started_at' => null,
            'undone_started_at' => self::STARTED_AT,
        ]);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     * @param  list<string>  $types
     * @return list<array<string, mixed>>
     */
    private function only(array $crud, array $types): array
    {
        return array_values(array_filter($crud, static fn (array $entry): bool => in_array($entry['type'], $types, true)));
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, array $data = []): array
    {
        return $this->numbered(['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud): TestResponse
    {
        return $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['client_id' => self::CLIENT_ID, 'crud' => $crud])
            ->assertOk()
            ->assertJsonCount(count($crud), 'results');
    }

    /**
     * @param  list<array<string, mixed>>  ...$batches
     */
    private function uploadWithoutNotice(array ...$batches): void
    {
        foreach ($batches as $crud) {
            $this->upload($crud)
                ->assertJsonPath('results.*.errors', array_fill(0, count($crud), null))
                ->assertJsonPath('results.*.status', array_fill(0, count($crud), 'applied'))
                ->assertJsonPath('results.*.warnings', array_fill(0, count($crud), null));
        }
    }
}
