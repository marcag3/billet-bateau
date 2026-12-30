<?php

namespace App\Support\Voyages;

use App\Actions\SendTripCancellationNotificationAction;
use App\Data\PowerSync\Voyages\VoyagePatchData;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Voyage;
use App\Notifications\BookingReactivationNotification;
use App\Support\BookingMail;
use App\Support\Bookings\BookingLifecycle;
use App\Support\ProgramTimezone;
use Carbon\CarbonInterface;
use Closure;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Optional;

/**
 * Creates and deletes departures, and changes their status, with what it does to the trip and its bookings. Devices ask
 * for it late, and not knowing what the others did: {@see self::outcome()} is the table of what is still accepted. It
 * accepts more than `resources/js/utilities/trip-voyage.ts`, which only offers what makes sense on the screen.
 *
 * Call it inside a transaction, so that a refusal leaves nothing behind, and once the user is known to manage the
 * program of the departure.
 */
final class VoyageLifecycle
{
    public function __construct(private readonly BookingLifecycle $bookings) {}

    /**
     * @param  (Closure(): void)|null  $edit  Fills and checks the other columns of the change. It is not called when
     *                                        the change is refused.
     *
     * @throws ValidationException when the change is refused
     */
    public function change(Voyage $voyage, VoyagePatchData $change, ?Closure $edit = null): VoyageChangeOutcome
    {
        $status = $voyage->status;
        $outcome = $this->outcome($voyage, $change);

        $this->fillTimes($voyage, $change);

        if ($edit !== null) {
            $edit();
        }

        $voyage->save();

        if ($outcome === VoyageChangeOutcome::AlreadyDone) {
            return $outcome;
        }

        // Another device may have changed the status since it was read.
        $voyage->refresh();

        if ($voyage->status !== $status && $this->outcome($voyage, $change) === VoyageChangeOutcome::AlreadyDone) {
            return VoyageChangeOutcome::AlreadyDone;
        }

        $requested = $this->requestedStatus($voyage, $change);

        if ($requested === VoyageStatus::Cancelled) {
            $this->cancelTrip($voyage, $change->cancellation_reason instanceof Optional ? null : $change->cancellation_reason);
        } elseif ($voyage->status === VoyageStatus::Cancelled) {
            $this->restoreTrip($voyage);
        } else {
            $voyage->update(['status' => $requested]);
        }

        return VoyageChangeOutcome::Applied;
    }

    /**
     * Cancels the trip for a device that did not know its departure. Whoever had boarded stays on the manifest.
     *
     * @param  bool  $isCreatedForIt  The departure only exists to cancel the trip: restoring the trip deletes it.
     *
     * @throws ValidationException when the boat has left
     */
    public function cancel(Voyage $voyage, ?string $reason = null, bool $isCreatedForIt = false): VoyageChangeOutcome
    {
        $voyage->refresh();
        $outcome = $this->cancellationOutcome($voyage);

        if ($outcome === VoyageChangeOutcome::Applied) {
            $this->cancelTrip($voyage, $reason, $isCreatedForIt);
        }

        return $outcome;
    }

    /**
     * Creates a departure, or writes it over the deleted one that has its id. That row is not erased first, because its aliases
     * and the boats and guides named here would go with it. Nothing else of it stays. Must run under the lock of the trip.
     *
     * @param  array<string, mixed>  $attributes
     * @param  list<string>  $crewIds  Of `voyage_boat` and `voyage_guide`: those that come back with the departure.
     */
    public static function create(array $attributes, array $crewIds = []): Voyage
    {
        $deleted = Voyage::onlyTrashed()->whereKey($attributes['id'])->where('program_id', $attributes['program_id'])->first();

        if ($deleted === null) {
            return Voyage::query()->create($attributes);
        }

        // Staff had moved it to another trip, whose guests must still find it: it goes on under another id.
        if ($deleted->trip_id !== $attributes['trip_id']) {
            $moved = $deleted->replicate()->forceFill(['id' => (string) Str::ulid()]);
            $moved->save();

            foreach (['voyage_aliases', 'voyage_boat', 'voyage_guide'] as $table) {
                DB::table($table)->where('voyage_id', $deleted->getKey())->update(['voyage_id' => $moved->getKey()]);
            }
        }

        foreach (['voyage_boat', 'voyage_guide'] as $table) {
            DB::table($table)->where('voyage_id', $deleted->getKey())->whereNotIn('id', $crewIds)->delete();
        }

        $nothing = array_fill_keys(array_keys($deleted->getAttributes()), null);
        $deleted->forceFill([...$nothing, ...$attributes, 'created_at' => now(), 'updated_at' => now()])->save();

        return $deleted;
    }

    /**
     * Marks the departure as deleted. Without a trip, nothing can bring it back: it is erased.
     *
     * @throws ValidationException
     */
    public function delete(Voyage $voyage): void
    {
        $block = self::deletionBlock($voyage);

        if ($block !== null) {
            $this->refuse($block);
        }

        $voyage->trip_id === null ? $voyage->forceDelete() : $voyage->delete();
    }

    /**
     * Why the departure cannot be deleted, null when it can.
     */
    public static function deletionBlock(Voyage $voyage): ?string
    {
        return match (true) {
            $voyage->status === VoyageStatus::Underway, $voyage->status === VoyageStatus::Completed => __('This voyage cannot be deleted while underway or completed.'),
            // Without its trip, a cancelled departure has nothing left to reopen or to restore.
            $voyage->status === VoyageStatus::Cancelled && $voyage->trip_id !== null => __('This voyage was cancelled and cannot be deleted: its trip would open to bookings again. To go back, restore the trip.'),
            default => null,
        };
    }

    /**
     * The table: a row for each status, a line for each status that a device may ask for. A change without a status
     * asks for the current one.
     *
     * @throws ValidationException
     */
    private function outcome(Voyage $voyage, VoyagePatchData $change): VoyageChangeOutcome
    {
        $this->assertNothingHappenedSince($voyage, $change);

        $requested = $this->requestedStatus($voyage, $change);
        $applied = VoyageChangeOutcome::Applied;
        $alreadyDone = VoyageChangeOutcome::AlreadyDone;

        return match ($voyage->status) {
            VoyageStatus::Draft, VoyageStatus::Ready => match ($requested) {
                $voyage->status => $alreadyDone,
                VoyageStatus::Draft, VoyageStatus::Ready => $applied,
                VoyageStatus::Underway => match (true) {
                    ! $this->hasStartTime($voyage, $change) => $this->refuseWithoutStartTime(),
                    $voyage->boats()->doesntExist() => $this->refuse(__('At least one boat must be assigned before departure.')),
                    default => $applied,
                },
                VoyageStatus::Completed => $this->refuseArrivalOnLand($voyage, $change),
                VoyageStatus::Cancelled => $this->cancellationOutcome($voyage),
            },
            VoyageStatus::Underway => match ($requested) {
                VoyageStatus::Draft => $this->refuse(__('An underway voyage cannot return to draft.'), 'status'),
                VoyageStatus::Ready => $this->undoesDeparture($change)
                    ? $applied
                    : $this->refuse(__('This voyage left before this change: it stays under way.')),
                VoyageStatus::Underway => $this->hasStartTime($voyage, $change) ? $alreadyDone : $this->refuseWithoutStartTime(),
                VoyageStatus::Completed => $this->hasArrivalTime($voyage, $change) ? $applied : $this->refuseWithoutArrivalTime(),
                VoyageStatus::Cancelled => $this->cancellationOutcome($voyage),
            },
            VoyageStatus::Completed => match (true) {
                $this->undoesArrival($change) => $this->hasStartTime($voyage, $change) ? $applied : $this->refuseWithoutStartTime(),
                default => $this->refuse(__('A completed voyage cannot be modified.')),
            },
            VoyageStatus::Cancelled => match ($requested) {
                VoyageStatus::Draft, VoyageStatus::Ready => $applied,
                VoyageStatus::Underway => $this->hasStartTime($voyage, $change)
                    ? $this->refuse(__('This voyage was cancelled and cannot start. Restore it first.'))
                    : $this->refuseWithoutStartTime(),
                VoyageStatus::Completed => $this->refuseArrivalOnLand($voyage, $change),
                VoyageStatus::Cancelled => $alreadyDone,
            },
        };
    }

    /**
     * @throws ValidationException
     */
    private function cancellationOutcome(Voyage $voyage): VoyageChangeOutcome
    {
        return match ($voyage->status) {
            VoyageStatus::Draft, VoyageStatus::Ready => VoyageChangeOutcome::Applied,
            VoyageStatus::Underway, VoyageStatus::Completed => $this->refuse(__('This trip cannot be cancelled after departure.')),
            VoyageStatus::Cancelled => VoyageChangeOutcome::AlreadyDone,
        };
    }

    /**
     * Refuses a change about a state of the departure that another device replaced before this one could send it.
     *
     * @throws ValidationException
     */
    private function assertNothingHappenedSince(Voyage $voyage, VoyagePatchData $change): void
    {
        if (
            $voyage->status === VoyageStatus::Underway
            && $this->undoesDeparture($change)
            && $this->isAnotherTime($voyage->started_at, $change->undone_started_at)
        ) {
            $this->refuse(__('This departure was also recorded or corrected on another device, at :time: it stays under way. If it is wrong, undo it again.', [
                'time' => ProgramTimezone::formatTime($voyage->started_at, app()->getLocale(), $voyage->program),
            ]));
        }

        if (
            $voyage->status === VoyageStatus::Completed
            && $this->undoesArrival($change)
            && $this->isAnotherTime($voyage->arrived_at, $change->undone_arrived_at)
        ) {
            $this->refuse(__('This arrival was also recorded or corrected on another device, at :time: the trip stays completed. If it is wrong, undo it again.', [
                'time' => ProgramTimezone::formatTime($voyage->arrived_at, app()->getLocale(), $voyage->program),
            ]));
        }

        if ($this->replacesAnotherTime($voyage, $change, $voyage->started_at, $change->started_at, $change->replaced_started_at)) {
            $this->refuse(__('The departure time was also recorded or corrected on another device: it stays at :time. If it is wrong, correct it again.', [
                'time' => ProgramTimezone::formatTime($voyage->started_at, app()->getLocale(), $voyage->program),
            ]));
        }

        if ($this->replacesAnotherTime($voyage, $change, $voyage->arrived_at, $change->arrived_at, $change->replaced_arrived_at)) {
            $this->refuse(__('The arrival time was also recorded or corrected on another device: it stays at :time. If it is wrong, correct it again.', [
                'time' => ProgramTimezone::formatTime($voyage->arrived_at, app()->getLocale(), $voyage->program),
            ]));
        }

        if ($voyage->status !== VoyageStatus::Cancelled) {
            return;
        }

        // Undoing a departure is not restoring its trip, which would email the guests.
        if ($this->undoesDeparture($change)) {
            $this->refuse(__('This voyage was cancelled meanwhile: it stays cancelled.'));
        }

        // The trip that it leaves would open to bookings again.
        if (
            ! $change->trip_id instanceof Optional
            && $voyage->trip_id !== null
            && $voyage->trip_id !== $change->trip_id
        ) {
            $this->refuse(__('This voyage was cancelled and cannot move to another trip. Restore it first.'));
        }
    }

    /**
     * Whether staff corrected a time without knowing the recorded one. Two devices may make the same correction. A
     * departure that has arrived takes no correction at all, and says so itself.
     *
     * @phpstan-assert-if-true CarbonInterface $recordedAt
     */
    private function replacesAnotherTime(
        Voyage $voyage,
        VoyagePatchData $change,
        ?CarbonInterface $recordedAt,
        CarbonInterface|Optional|null $correctedAt,
        CarbonInterface|Optional|null $replacedAt,
    ): bool {
        return $voyage->status !== VoyageStatus::Completed
            && $change->status instanceof Optional
            && ($replacedAt === null || $this->isAnotherTime($recordedAt, $replacedAt))
            && $this->isAnotherTime($recordedAt, $correctedAt);
    }

    /**
     * The database keeps whole seconds, and a device milliseconds. A device that queued its undo before the field
     * existed does not say which time it saw.
     *
     * @phpstan-assert-if-true CarbonInterface $recordedAt
     */
    private function isAnotherTime(?CarbonInterface $recordedAt, CarbonInterface|Optional|null $seenAt): bool
    {
        return $recordedAt !== null
            && $seenAt instanceof CarbonInterface
            && $recordedAt->getTimestamp() !== $seenAt->getTimestamp();
    }

    private function requestedStatus(Voyage $voyage, VoyagePatchData $change): VoyageStatus
    {
        return is_string($change->status) ? VoyageStatus::from($change->status) : $voyage->status;
    }

    /**
     * Staff who undo a departure clear its time. A device offline that cancels a trip, then restores it, does not:
     * the departure may have left meanwhile.
     */
    private function undoesDeparture(VoyagePatchData $change): bool
    {
        return $change->started_at === null;
    }

    /**
     * Staff who undo an arrival clear its time. A device offline that starts the departure late does not.
     */
    private function undoesArrival(VoyagePatchData $change): bool
    {
        return $change->status === VoyageStatus::Underway->value && $change->arrived_at === null;
    }

    /**
     * Whether a departure that already left is started once more, by a second device: the time received first stays.
     * Staff who correct the time do not send the status.
     */
    private function startsAgain(Voyage $voyage, VoyagePatchData $change): bool
    {
        return $voyage->status === VoyageStatus::Underway && $change->status === VoyageStatus::Underway->value;
    }

    /** Whether the departure has a start time once the change is made. */
    private function hasStartTime(Voyage $voyage, VoyagePatchData $change): bool
    {
        return ($change->started_at instanceof Optional || $this->startsAgain($voyage, $change)
            ? $voyage->started_at
            : $change->started_at) !== null;
    }

    private function hasArrivalTime(Voyage $voyage, VoyagePatchData $change): bool
    {
        return ($change->arrived_at instanceof Optional ? $voyage->arrived_at : $change->arrived_at) !== null;
    }

    private function fillTimes(Voyage $voyage, VoyagePatchData $change): void
    {
        if (! $change->started_at instanceof Optional && ! $this->startsAgain($voyage, $change)) {
            $voyage->started_at = $change->started_at;
        }

        if (! $change->arrived_at instanceof Optional) {
            $voyage->arrived_at = $change->arrived_at;
        }
    }

    /**
     * @throws ValidationException
     */
    private function refuseArrivalOnLand(Voyage $voyage, VoyagePatchData $change): never
    {
        if (! $this->hasArrivalTime($voyage, $change)) {
            $this->refuseWithoutArrivalTime();
        }

        $this->refuse(__('Only an underway voyage can be marked as arrived.'));
    }

    /**
     * @throws ValidationException
     */
    private function refuseWithoutStartTime(): never
    {
        $this->refuse(__('A departure start time is required when marking underway.'), 'started_at');
    }

    /**
     * @throws ValidationException
     */
    private function refuseWithoutArrivalTime(): never
    {
        $this->refuse(__('An arrival time is required when marking completed.'), 'arrived_at');
    }

    /**
     * @throws ValidationException
     */
    private function refuse(string $reason, string $field = 'voyage'): never
    {
        throw ValidationException::withMessages([$field => $reason]);
    }

    /**
     * The guests read the reason in their email.
     *
     * @throws ValidationException
     */
    private function cancelTrip(Voyage $voyage, ?string $reason, bool $isCreatedForIt = false): void
    {
        if ($voyage->trip_id === null) {
            $this->refuse(__('This voyage is not linked to a trip and cannot be cancelled.'));
        }

        DB::transaction(function () use ($voyage, $reason, $isCreatedForIt): void {
            $voyage->cancelled_from_status = $isCreatedForIt ? null : $voyage->status->value;
            $voyage->cancellation_reason = Str::squish((string) $reason) ?: null;

            $bookings = $this->bookings->cancelAllWithTrip($voyage);

            $voyage->status = VoyageStatus::Cancelled;
            $voyage->save();

            // The emails give the reason.
            BookingMail::loadFor($bookings);
            $bookings->each(static fn (Booking $booking) => SendTripCancellationNotificationAction::run($booking));
        });
    }

    /**
     * Brings back the bookings that were cancelled with the trip, and the status that the departure had.
     *
     * @throws ValidationException
     */
    private function restoreTrip(Voyage $voyage): void
    {
        $trip = $voyage->trip;

        if ($trip === null) {
            $this->refuse(__('This voyage is not linked to a trip and cannot be uncancelled.'));
        }

        if (! $trip->isRestorable()) {
            $this->refuse(__('The day of this trip is over: it can no longer be uncancelled.'));
        }

        $bookings = DB::transaction(function () use ($voyage): Collection {
            $bookings = $this->bookings->restoreAllWithTrip($voyage);

            // It was created to cancel the trip. Another device may have boarded someone on it since: they stay
            // on the manifest.
            if ($voyage->cancelled_from_status === null && $voyage->passengers()->doesntExist()) {
                $voyage->delete();

                return $bookings;
            }

            $voyage->status = $voyage->cancelled_from_status === VoyageStatus::Draft->value
                ? VoyageStatus::Draft
                : VoyageStatus::Ready;
            $voyage->cancelled_from_status = null;
            $voyage->cancellation_reason = null;
            $voyage->save();

            return $bookings;
        });

        foreach ($bookings as $booking) {
            if (! $booking->isConfirmationExpired()) {
                BookingMail::send($booking, new BookingReactivationNotification($booking));
            }
        }
    }
}
