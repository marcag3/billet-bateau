<?php

namespace App\Actions\PowerSync;

use App\Actions\SendBookingConfirmationNotificationAction;
use App\Data\PowerSync\Bookings\BookingPatchData;
use App\Data\PowerSync\Bookings\BookingPutData;
use App\Data\PowerSync\Bookings\BookingPutPayloadResolver;
use App\Data\PowerSync\Bookings\BookingResolvedPutData;
use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Models\Trip;
use App\Models\Voyage;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\UploadWarnings;
use App\Support\Bookings\BoardedBooking;
use App\Support\Trips\TripSeatOccupancy;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see Booking} rows (bookings upload type).
 *
 * @extends PowerSyncCrudAction<BookingPutData, BookingPatchData>
 */
final class ApplyBookingPowerSyncCrudAction extends PowerSyncCrudAction
{
    public function __construct(
        private readonly ModifiedBookings $modifiedBookings,
        private readonly UploadWarnings $uploadWarnings,
    ) {}

    protected function tableName(): string
    {
        return 'bookings';
    }

    protected function putDataClass(): string
    {
        return BookingPutData::class;
    }

    protected function patchDataClass(): string
    {
        return BookingPatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $booking = Booking::withTrashed()->whereKey($id)->first();

        if ($booking === null || $booking->trashed()) {
            return;
        }

        $this->assertProgramManaged((string) $booking->program_id, $userId);

        if ($booking->bookingTickets()->exists()) {
            throw ValidationException::withMessages([
                'booking' => __('This booking has tickets and cannot be deleted.'),
            ]);
        }

        if ($booking->checkIn()->exists()) {
            throw ValidationException::withMessages([
                'booking' => __('This booking has a check-in and cannot be deleted.'),
            ]);
        }

        $booking->update(['cancelled_by' => BookingCancelledBy::Staff]);
        $booking->delete();
    }

    /**
     * @param  BookingPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = Booking::withTrashed()->whereKey($id)->first();

        $programIdFromData = $dto->program_id instanceof Optional
            ? null
            : $dto->program_id;

        if ($existing !== null) {
            $programId = (string) $existing->program_id;
            if ($programIdFromData !== null && $programIdFromData !== $programId) {
                throw new AuthorizationException;
            }
        } else {
            $programId = $programIdFromData;
            if ($programId === null) {
                throw ValidationException::withMessages([
                    'data.program_id' => __('Program is required.'),
                ]);
            }
        }

        $this->assertProgramManaged($programId, $userId);

        $merged = BookingPutPayloadResolver::resolve($dto, $existing);
        $resolved = BookingResolvedPutData::validateAndCreate($merged);

        $trip = $this->resolveTripForBooking($resolved->trip_id, $programId);

        $attributes = [
            'program_id' => $programId,
            'trip_id' => $trip->getKey(),
            'contact_name' => $resolved->contact_name,
            'contact_email' => $resolved->contact_email,
            'contact_phone' => $resolved->contact_phone,
        ];

        if ($existing !== null) {
            $existing->forceFill($attributes);

            if ($existing->trashed() || $existing->isDirty('trip_id')) {
                $existing->markConfirmed();
                $existing->restartDepartureFollowUp();
            }

            if ($existing->trashed()) {
                $existing->cancelled_by = null;
                $existing->cancelled_by_voyage_id = null;
                $existing->restore();
            } else {
                $existing->save();
            }

            if ($existing->wasChanged('trip_id')) {
                $this->leavePreviousTrips($existing);
            }

            if ($existing->wasChanged()) {
                $this->modifiedBookings->add($existing);
            }

            return;
        }

        Booking::query()->create([
            'id' => $id,
            ...$attributes,
        ]);
    }

    /**
     * @param  BookingPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $booking = Booking::withTrashed()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged((string) $booking->program_id, $userId);

        $wasTrashed = $booking->trashed();
        $tripIdChanged = false;
        $restoring = false;

        if (! ($patch->program_id instanceof Optional)) {
            $incoming = $patch->program_id;
            if ($incoming !== null && $incoming !== (string) $booking->program_id) {
                throw new AuthorizationException;
            }
        }

        if (! ($patch->trip_id instanceof Optional)) {
            if ($patch->trip_id === null || $patch->trip_id === '') {
                throw ValidationException::withMessages([
                    'data.trip_id' => __('Trip is required.'),
                ]);
            }

            $this->resolveTripForBooking($patch->trip_id, (string) $booking->program_id);
            $tripIdChanged = (string) $booking->trip_id !== (string) $patch->trip_id;
            $booking->trip_id = $patch->trip_id;
        }

        if (! ($patch->contact_name instanceof Optional)) {
            if ($patch->contact_name === null || trim($patch->contact_name) === '') {
                throw ValidationException::withMessages([
                    'data.contact_name' => __('Contact name is required.'),
                ]);
            }
            $booking->contact_name = trim($patch->contact_name);
        }

        if (! ($patch->contact_email instanceof Optional)) {
            $booking->contact_email = $patch->contact_email === null || trim((string) $patch->contact_email) === ''
                ? null
                : trim($patch->contact_email);
        }

        if (! ($patch->contact_phone instanceof Optional)) {
            $booking->contact_phone = $patch->contact_phone === null || trim((string) $patch->contact_phone) === ''
                ? null
                : trim($patch->contact_phone);
        }

        if (! ($patch->deleted_at instanceof Optional)) {
            if ($wasTrashed && $patch->deleted_at === null) {
                $restoring = true;
            }

            $alreadyCancelledByCustomer = $wasTrashed
                && $booking->cancelled_by === BookingCancelledBy::Customer;

            if ($patch->deleted_at === null) {
                $booking->deleted_at = null;
            } elseif (! $alreadyCancelledByCustomer) {
                $booking->deleted_at = $patch->deleted_at;
                $booking->cancelled_by = BookingCancelledBy::Staff;
                $booking->cancelled_by_voyage_id = null;
            }
        } elseif ($wasTrashed && $tripIdChanged) {
            $restoring = true;
            $booking->deleted_at = null;
            $booking->cancelled_by_voyage_id = null;
        }

        if ($restoring) {
            $this->assertCanRestoreBooking($booking);

            $booking->cancelled_by = null;
            $booking->cancelled_by_voyage_id = null;
        }

        if (! ($patch->cancelled_by_voyage_id instanceof Optional)) {
            if ($patch->cancelled_by_voyage_id !== null
                && Voyage::query()
                    ->whereKey($patch->cancelled_by_voyage_id)
                    ->where('program_id', $booking->program_id)
                    ->doesntExist()) {
                throw ValidationException::withMessages([
                    'data.cancelled_by_voyage_id' => __('The selected departure is invalid.'),
                ]);
            }

            $booking->cancelled_by_voyage_id = $patch->cancelled_by_voyage_id;
        }

        // Staff who confirm, move or restore a booking vouch for the guest.
        $confirming = ! $booking->isConfirmed()
            && ($patch->confirmation_expires_at === null || $tripIdChanged || $restoring);

        if ($confirming) {
            $booking->markConfirmed();
        }

        if ($tripIdChanged || $restoring) {
            $booking->restartDepartureFollowUp();

            TripSeatOccupancy::guard(
                (string) $booking->trip_id,
                'data.trip_id',
                function () use ($booking, $tripIdChanged): void {
                    $booking->save();

                    // A seat given away on the previous trip is a normal reservation on the new one.
                    if ($tripIdChanged) {
                        $booking->bookingTickets()->update(['released_at' => null]);
                        $this->leavePreviousTrips($booking);
                    }
                },
            );
        } else {
            // Like boarding, a confirmation on the dock is accepted even over capacity: these guests are
            // there, and a rejected upload would take them off the list. The lock only makes sure that a
            // guest booking online at the same moment sees their seats as taken.
            if ($confirming) {
                Trip::query()->whereKey($booking->trip_id)->lockForUpdate()->first();
            }

            $booking->save();
        }

        if ($booking->trashed() && ! ($patch->deleted_at instanceof Optional) && $booking->passengers()->exists()) {
            $this->uploadWarnings->add(__('Someone had already boarded with this booking. They stay on the manifest.'));
        }

        if (! $booking->wasChanged() || $booking->trashed()) {
            return;
        }

        if ($confirming && ! $tripIdChanged && ! $restoring) {
            if ($booking->checkIn()->doesntExist()) {
                SendBookingConfirmationNotificationAction::run($booking);
            }

            return;
        }

        $this->modifiedBookings->add($booking);
    }

    private function leavePreviousTrips(Booking $booking): void
    {
        if (BoardedBooking::leavePreviousTrips($booking)) {
            $this->uploadWarnings->add(
                __('Someone had already boarded with this booking on its previous trip. They stay on that manifest, without the booking.'),
            );
        }
    }

    private function resolveTripForBooking(string $tripId, string $programId): Trip
    {
        $trip = Trip::query()
            ->whereKey($tripId)
            ->where('program_id', $programId)
            ->first();

        if ($trip === null) {
            throw ValidationException::withMessages([
                'data.trip_id' => __('The selected trip is not available for this program.'),
            ]);
        }

        return $trip;
    }

    private function assertCanRestoreBooking(Booking $booking): void
    {
        if ($booking->cancelled_by_voyage_id !== null) {
            throw ValidationException::withMessages([
                'booking' => __('This booking was cancelled with the trip and cannot be restored individually.'),
            ]);
        }
    }
}
