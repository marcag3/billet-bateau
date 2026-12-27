<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\Trips\TripPatchData;
use App\Data\PowerSync\Trips\TripPutData;
use App\Data\PowerSync\Trips\TripPutPayloadResolver;
use App\Data\PowerSync\Trips\TripResolvedPutData;
use App\Data\PowerSync\Values\TicketSetupParser;
use App\Models\Product;
use App\Models\Trip;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\UploadWarnings;
use Carbon\CarbonImmutable;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see Trip} rows (trips upload type).
 *
 * @extends PowerSyncCrudAction<TripPutData, TripPatchData>
 */
final class ApplyTripPowerSyncCrudAction extends PowerSyncCrudAction
{
    public function __construct(
        private readonly ModifiedBookings $modifiedBookings,
        private readonly UploadWarnings $uploadWarnings,
    ) {}

    protected function tableName(): string
    {
        return 'trips';
    }

    protected function putDataClass(): string
    {
        return TripPutData::class;
    }

    protected function patchDataClass(): string
    {
        return TripPatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $trip = Trip::query()->whereKey($id)->first();

        if ($trip === null) {
            return;
        }

        $this->assertProgramManaged($trip->program_id, $userId);

        // A cancelled booking still refers to its trip.
        if ($trip->bookings()->withTrashed()->exists()) {
            throw ValidationException::withMessages([
                'trip' => __('This trip has bookings and cannot be deleted.'),
            ]);
        }

        $trip->delete();
    }

    /**
     * @param  TripPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = Trip::query()->whereKey($id)->first();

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

        $merged = TripPutPayloadResolver::resolve($dto, $existing);
        $resolved = TripResolvedPutData::validateAndCreate($merged);

        $this->assertProductBelongsToProgram($resolved->product_id, $programId);

        $trip = $existing ?? new Trip(['id' => $id]);
        $trip->fill([
            'program_id' => $programId,
            'product_id' => $resolved->product_id,
            'scheduled_departure_at' => $resolved->scheduled_departure_at,
            'ticket_setup' => $resolved->ticket_setup,
        ]);

        $this->save($trip);
    }

    /**
     * @param  TripPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $trip = Trip::query()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged($trip->program_id, $userId);

        if (! ($patch->program_id instanceof Optional)) {
            $incoming = $patch->program_id;
            if ($incoming !== null && $incoming !== (string) $trip->program_id) {
                throw new AuthorizationException;
            }
        }

        if (! ($patch->scheduled_departure_at instanceof Optional)) {
            $trip->scheduled_departure_at = $patch->scheduled_departure_at;
        }

        if (! ($patch->product_id instanceof Optional)) {
            $this->assertProductBelongsToProgram($patch->product_id, (string) $trip->program_id);
            $trip->product_id = $patch->product_id;
        }

        if (! ($patch->ticket_setup instanceof Optional)) {
            $trip->ticket_setup = TicketSetupParser::parse($patch->ticket_setup);
        }

        $this->save($trip);

        if ($patch->announced_previous_departure_at instanceof CarbonImmutable) {
            $this->uploadWarnings->addAnnouncedReschedule($trip, $patch->announced_previous_departure_at);
        }
    }

    /**
     * When a trip changes time, its guests get an email once the batch ends, then their reminders again, for
     * the new time. Their "I'm coming" answers for the old time no longer count.
     */
    private function save(Trip $trip): void
    {
        $isRescheduled = $trip->exists && $trip->isDirty('scheduled_departure_at');

        if ($isRescheduled) {
            $this->modifiedBookings->addRescheduled($trip);
        }

        $trip->save();

        if (! $isRescheduled) {
            return;
        }

        $trip->bookings()->withTrashed()->update([
            'early_reminder_sent_at' => null,
            'morning_reminder_sent_at' => null,
            'attendance_confirmed_at' => null,
        ]);
    }

    private function assertProductBelongsToProgram(string $productId, string $programId): void
    {
        $product = Product::query()->whereKey($productId)->first();

        if ($product === null || (string) $product->program_id !== $programId) {
            throw ValidationException::withMessages([
                'data.product_id' => __('Product must belong to the same program.'),
            ]);
        }
    }
}
