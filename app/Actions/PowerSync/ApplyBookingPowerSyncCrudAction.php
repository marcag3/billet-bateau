<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\Bookings\BookingPatchData;
use App\Data\PowerSync\Bookings\BookingPutData;
use App\Data\PowerSync\Support\PowerSyncOptional;
use App\Models\Booking;
use App\Models\Trip;
use App\Notifications\BookingConfirmationNotification;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\UploadWarnings;
use App\Support\BookingMail;
use App\Support\Bookings\BookingChange;
use App\Support\Bookings\BookingLifecycle;
use App\Support\Bookings\BookingLock;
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
        private readonly BookingLifecycle $lifecycle,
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

        $this->lifecycle->cancelByStaff($booking, static function (Booking $booking): void {
            if ($booking->bookingTickets()->exists()) {
                throw ValidationException::withMessages([
                    'booking' => __('This booking has tickets and cannot be deleted.'),
                ]);
            }

            if ($booking->passengers()->exists()) {
                throw ValidationException::withMessages([
                    'booking' => __('Someone boarded with this booking, and it cannot be deleted.'),
                ]);
            }
        });
    }

    /**
     * Only creates bookings. One that exists already is a creation sent again because its upload got no answer:
     * it stays as it is, since its guest or another device may have cancelled, moved or corrected it meanwhile.
     *
     * @param  BookingPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = Booking::withTrashed()->whereKey($id)->first();
        $programId = $dto->program_id instanceof Optional ? null : $dto->program_id;

        if ($existing !== null) {
            $this->assertProgramUnchanged((string) $existing->program_id, $programId);
            $this->assertProgramManaged((string) $existing->program_id, $userId);
            $this->warnIfCancelledWithTrip($existing);

            return;
        }

        $tripId = PowerSyncOptional::resolve($dto->trip_id, null);
        $contactName = PowerSyncOptional::resolve($dto->contact_name, null);

        $this->assertFilled('program_id', $programId, __('Program is required.'));
        $this->assertProgramManaged($programId, $userId);
        $this->assertFilled('trip_id', $tripId, __('Trip is required.'));
        $this->assertFilled('contact_name', $contactName, __('Contact name is required.'));

        $trip = $this->resolveTripForBooking($tripId, $programId);

        // The first upload may still have been running.
        $existing = BookingLock::acquire($id, $trip->getKey());

        if ($existing !== null) {
            $this->warnIfCancelledWithTrip($existing);

            return;
        }

        $this->modifiedBookings->rememberBefore($id);

        $booking = Booking::query()->create([
            'id' => $id,
            'program_id' => $programId,
            'trip_id' => $trip->getKey(),
            'contact_name' => $contactName,
            'contact_email' => PowerSyncOptional::resolve($dto->contact_email, null) ?: null,
            'contact_phone' => PowerSyncOptional::resolve($dto->contact_phone, null) ?: null,
        ]);

        if ($this->lifecycle->cancelIfTripIsCancelled($booking)) {
            // A device offline did not know that the trip was cancelled. The booking follows it like the others: it
            // comes back with the trip, and its guest gets the same email.
            $this->modifiedBookings->addCancelledWithTrip($booking);
            $this->uploadWarnings->addCancelledWithTrip($booking);
        }
    }

    /**
     * @param  BookingPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $booking = Booking::withTrashed()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged((string) $booking->program_id, $userId);

        $change = $this->lifecycle->changeByStaff($booking, $patch, function (Booking $booking) use ($id, $patch): void {
            $this->modifiedBookings->rememberBefore($id);
            $this->fillFromPatch($booking, $patch);
        });

        $this->warnStaff($change, $patch);
        $this->tellGuest($change);
    }

    /**
     * Checks the patch and fills the columns that no transition changes.
     *
     * @throws AuthorizationException|ValidationException
     */
    private function fillFromPatch(Booking $booking, BookingPatchData $patch): void
    {
        $this->assertProgramUnchanged(
            (string) $booking->program_id,
            $patch->program_id instanceof Optional ? null : $patch->program_id,
        );

        if (! ($patch->trip_id instanceof Optional)) {
            if ($patch->trip_id === null || $patch->trip_id === '') {
                throw ValidationException::withMessages([
                    'data.trip_id' => __('Trip is required.'),
                ]);
            }

            $this->resolveTripForBooking($patch->trip_id, (string) $booking->program_id);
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
    }

    private function warnStaff(BookingChange $change, BookingPatchData $patch): void
    {
        $booking = $change->booking;

        if ($change->hasLeftSomeoneAboard) {
            $this->uploadWarnings->add(
                __('Someone had already boarded with this booking on its previous trip. They stay on that manifest, without the booking.'),
            );
        }

        if ($change->isCancelledWithTrip) {
            $this->uploadWarnings->addCancelledWithTrip($booking);

            return;
        }

        $isPutOnTrip = is_string($patch->trip_id) || $patch->deleted_at === null || $patch->confirmation_expires_at === null;

        if ($isPutOnTrip && $change->staysCancelledWithTrip) {
            $this->warnIfCancelledWithTrip($booking);
        }

        if ($booking->trashed() && is_string($patch->deleted_at) && $booking->passengers()->exists()) {
            $this->uploadWarnings->add(__('Someone had already boarded with this booking. They stay on the manifest.'));
        }

        // With the same time, it is this cancellation sent again; with another one, the guest already knew.
        if ($patch->is_email_announced === true
            && $booking->trashed()
            && ($change->previouslyCancelledAt === null || $booking->deleted_at->equalTo($change->previouslyCancelledAt))) {
            $this->uploadWarnings->addAnnouncedCancellation($booking);
        }
    }

    private function tellGuest(BookingChange $change): void
    {
        $booking = $change->booking;

        if ($change->isCancelledWithTrip || $change->isGuestUnaware) {
            $this->modifiedBookings->addCancelledWithTrip($booking);
        } elseif ($booking->trashed() && $change->previouslyCancelledAt === null) {
            $this->modifiedBookings->addCancelledByStaff($booking);
        }

        if ($booking->trashed() || ! $booking->wasChanged()) {
            return;
        }

        if ($change->isConfirmed && ! $change->isMoved && ! $change->isRestored) {
            if ($booking->passengers()->doesntExist()) {
                BookingMail::send($booking, new BookingConfirmationNotification($booking));
            }

            return;
        }

        $this->modifiedBookings->add($booking);
    }

    private function warnIfCancelledWithTrip(Booking $booking): void
    {
        if ($booking->isCancelledWithTrip()) {
            $this->uploadWarnings->addCancelledWithTrip($booking);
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
}
