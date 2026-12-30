<?php

namespace App\Actions\PowerSync;

use App\Actions\PowerSync\Concerns\ReplacesBanner;
use App\Data\PowerSync\Programs\ProgramPatchData;
use App\Data\PowerSync\Programs\ProgramPutData;
use App\Data\PowerSync\Values\SlugNormalizer;
use App\Enums\ProgramRole;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Program;
use App\Models\User;
use App\Models\Voyage;
use App\PowerSync\DeletedPrograms;
use App\Support\BookingQuestions;
use App\Support\Bookings\BookingLock;
use App\Support\ProgramTimezone;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see Program} rows (programs upload type).
 *
 * @extends PowerSyncCrudAction<ProgramPutData, ProgramPatchData>
 */
final class ApplyProgramPowerSyncCrudAction extends PowerSyncCrudAction
{
    use ReplacesBanner;

    public function __construct(private readonly FollowUpPowerSyncUploadBatchAction $followUp) {}

    protected function putDataClass(): string
    {
        return ProgramPutData::class;
    }

    protected function patchDataClass(): string
    {
        return ProgramPatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $program = Program::query()->whereKey($id)->first();

        if ($program === null) {
            return;
        }

        if (User::query()->findOrFail($userId)->cannot('delete', $program)) {
            throw ValidationException::withMessages([
                'program' => [__('Only the owner of the program can delete it.')],
            ]);
        }

        $program = BookingLock::program($id);

        if ($program === null) {
            return;
        }

        $this->assertNobodyOnBoard($program);
        $this->assertNobodyExpected($program);
        $this->followUp->tellGuestsBeforeDeletion($id);

        $previousBannerKey = $program->banner_object_key;
        $program->delete();
        $this->deleteBanner($previousBannerKey);
    }

    /**
     * Another device may have boarded guests without the owner knowing. Must run under the lock of the program.
     *
     * @throws ValidationException
     */
    private function assertNobodyOnBoard(Program $program): void
    {
        $departures = Voyage::query()
            ->whereBelongsTo($program)
            ->whereNotIn('status', [VoyageStatus::Completed, VoyageStatus::Cancelled])
            ->has('passengers')
            ->with('trip')
            ->get();

        if ($departures->isEmpty()) {
            return;
        }

        $first = $departures->map(static fn (Voyage $voyage): ?CarbonInterface => $voyage->trip->scheduled_departure_at
            ?? $voyage->scheduled_departure_at
            ?? $voyage->started_at
            ?? $voyage->created_at)->min();

        throw ValidationException::withMessages([
            'program' => [trans_choice(
                'Guests are on board the voyage of :day at :time. In “Voyages”, mark its arrival, or delete it if it never left. Then delete the program again.|Guests are on board :count voyages, the first on :day at :time. In “Voyages”, mark their arrival, or delete those that never left. Then delete the program again.',
                $departures->count(),
                $this->dayAndTime($first, $program),
            )],
        ]);
    }

    /**
     * A deletion tells no guest, unlike the cancellation of their trip: they would come to the dock. A trip of today that
     * has not left is only late, and the app still lets staff cancel it. Same rule as `upcomingDepartures()` in
     * `useCancellationDialogs.ts`. Must run under the lock of the program.
     *
     * @throws ValidationException
     */
    private function assertNobodyExpected(Program $program): void
    {
        $bookings = Booking::query()
            ->whereBelongsTo($program)
            ->notExpired()
            ->whereHas('trip', static fn (Builder $trips) => $trips
                ->where('scheduled_departure_at', '>=', ProgramTimezone::startOfToday($program))
                ->whereDoesntHave('voyages', static fn (Builder $voyages) => $voyages
                    ->whereIn('status', [VoyageStatus::Underway, VoyageStatus::Completed, VoyageStatus::Cancelled])))
            ->with('trip')
            ->get();

        if ($bookings->isEmpty()) {
            return;
        }

        $first = $bookings->min(static fn (Booking $booking): ?CarbonInterface => $booking->trip?->scheduled_departure_at);

        throw ValidationException::withMessages([
            'program' => [trans_choice(
                'A booking is still to come, on :day at :time. First cancel its trip in “Control panel”, to tell the guest. If the trip cannot be cancelled, cancel the booking in “Bookings”. Then delete the program again.|:count bookings are still to come, the first on :day at :time. First cancel your upcoming trips in “Control panel”, to tell the guests. If a trip cannot be cancelled, cancel its bookings in “Bookings”. Then delete the program again.',
                $bookings->count(),
                $this->dayAndTime($first, $program),
            )],
        ]);
    }

    /**
     * @return array{day: string, time: string}
     */
    private function dayAndTime(CarbonInterface $instant, Program $program): array
    {
        return [
            'day' => ProgramTimezone::formatDay($instant, app()->getLocale(), $program),
            'time' => ProgramTimezone::formatTime($instant, app()->getLocale(), $program),
        ];
    }

    protected function patchesExistingRow(string $id): bool
    {
        return Program::query()->whereKey($id)->exists();
    }

    /**
     * Creates the program with its defaults, then changes it like any other: each column is read in one place. An app not
     * updated yet, which does not number its changes, may send the creation again after someone deleted the program.
     *
     * @param  ProgramPutData  $dto
     *
     * @throws ModelNotFoundException when it was deleted: it does not come back
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $name = $dto->name instanceof Optional ? __('Untitled') : $dto->name;
        $today = CarbonImmutable::today(is_string($dto->timezone) ? $dto->timezone : ProgramTimezone::DEFAULT);

        $program = Program::query()->createOrFirst(['id' => $id], [
            'name' => $name,
            'slug' => $this->assignUniqueSlug($id, $this->baseSlug($dto->slug, $name)),
            'theme_color' => '#000000',
            'start_date' => $today,
            'end_date' => $today->addYear(),
        ]);

        if ($program->wasRecentlyCreated) {
            // Read once the row is there: until then, the deletion may not be over.
            if (DeletedPrograms::includeAny([$id])) {
                throw (new ModelNotFoundException)->setModel(Program::class, [$id]);
            }

            $program->users()->attach($userId, ['role' => ProgramRole::Owner->value]);
        }

        $this->applyPatch($id, $dto, $userId);
    }

    /**
     * @param  ProgramPutData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $program = Program::query()->whereKey($id)->firstOrFail();

        $this->ensureUserManagesProgram($program, $userId);

        $previousBannerKey = $program->banner_object_key;

        if (! ($patch->name instanceof Optional)) {
            $program->name = $patch->name;
        }

        if (! ($patch->description instanceof Optional)) {
            $program->description = $patch->description;
        }

        if (! ($patch->theme_color instanceof Optional)) {
            $program->theme_color = $patch->theme_color;
        }

        if (! ($patch->is_active instanceof Optional)) {
            $program->is_active = (bool) $patch->is_active;
        }

        if (! ($patch->slug instanceof Optional)) {
            $program->slug = $this->assignUniqueSlug($id, $this->baseSlug($patch->slug, $program->name));
        }

        if (! ($patch->line_1 instanceof Optional)) {
            $program->line_1 = $patch->line_1;
        }

        if (! ($patch->line_2 instanceof Optional)) {
            $program->line_2 = $patch->line_2;
        }

        if (! ($patch->city instanceof Optional)) {
            $program->city = $patch->city;
        }

        if (! ($patch->postal_code instanceof Optional)) {
            $program->postal_code = $patch->postal_code;
        }

        if (! ($patch->country instanceof Optional)) {
            $program->country = $patch->country;
        }

        if (! ($patch->timezone instanceof Optional)) {
            $program->timezone = $patch->timezone;
        }

        if (! ($patch->booking_questions instanceof Optional)) {
            $bookingQuestions = $this->normalizeBookingQuestions($patch->booking_questions);
            BookingQuestions::ensureWithinLimits(
                $bookingQuestions,
                $this->normalizeBookingQuestions($program->booking_questions),
            );
            $program->booking_questions = $bookingQuestions;
        }

        if (! ($patch->email_signature instanceof Optional)) {
            $program->email_signature = $patch->email_signature;
        }

        if (! ($patch->start_date instanceof Optional)) {
            $program->start_date = CarbonImmutable::parse($patch->start_date)->startOfDay();
        }

        if (! ($patch->end_date instanceof Optional)) {
            $program->end_date = CarbonImmutable::parse($patch->end_date)->startOfDay();
        }

        if ($program->start_date->gt($program->end_date)) {
            throw ValidationException::withMessages([
                'end_date' => [__('The end date must be on or after the start date.')],
            ]);
        }

        $this->patchBanner($program, $patch);

        $program->save();

        $this->deleteReplacedBanner($previousBannerKey, $program->banner_object_key);
    }

    /**
     * @param  list<string>|string|array<array-key, mixed>|null  $rawQuestions
     * @return list<string>
     */
    private function normalizeBookingQuestions(array|string|null $rawQuestions): array
    {
        if ($rawQuestions === null || $rawQuestions === '') {
            return [];
        }

        $decoded = is_string($rawQuestions) ? json_decode($rawQuestions, true) : $rawQuestions;
        if (! is_array($decoded)) {
            throw ValidationException::withMessages([
                'data.booking_questions' => __('The booking questions cannot be read. Enter them again in the program.'),
            ]);
        }

        return BookingQuestions::list($decoded);
    }

    /** Some alphabets leave nothing of a slug, or of a name. */
    private function baseSlug(string|Optional|null $slug, string $name): string
    {
        return ($slug instanceof Optional ? null : $slug) ?? SlugNormalizer::normalize($name) ?? 'program';
    }

    private function ensureUserManagesProgram(Program $program, string $userId): void
    {
        if (! $program->userCanManage($userId)) {
            throw new AuthorizationException;
        }
    }

    private function assignUniqueSlug(string $programId, string $baseSlug): string
    {
        $base = Str::lower($baseSlug);
        if ($base === '') {
            $base = 'program';
        }
        if (mb_strlen($base) > 255) {
            $base = Str::limit($base, 255, '');
        }
        if ($base === '') {
            $base = 'program';
        }

        if (! $this->slugInUse($base, $programId)) {
            return $base;
        }

        $n = 2;
        while (true) {
            $tail = (string) $n;
            $room = 255 - strlen($tail) - 1;
            if ($room < 1) {
                return $this->appendUniqueToken($base, $programId);
            }
            $shortBase = rtrim(mb_substr($base, 0, (int) $room), '-');
            $candidate = $shortBase.'-'.$n;
            if (! $this->slugInUse($candidate, $programId)) {
                return $candidate;
            }
            if ($n > 1000) {
                return $this->appendUniqueToken($base, $programId);
            }
            $n++;
        }
    }

    private function appendUniqueToken(string $base, string $programId): string
    {
        for ($i = 0; $i < 32; $i++) {
            $token = Str::lower(Str::random(6));
            $room = 255 - strlen($token) - 1;
            if ($room < 1) {
                continue;
            }
            $prefix = Str::limit($base, (int) $room, '');

            $candidate = $prefix !== '' ? $prefix.'-'.$token : $token;

            if (mb_strlen($candidate) > 255) {
                $candidate = Str::limit($candidate, 255, '');
            }

            if (! $this->slugInUse($candidate, $programId)) {
                return $candidate;
            }
        }

        return $base.'-'.str_pad((string) (hrtime(true) % 100_000), 5, '0', STR_PAD_LEFT);
    }

    private function slugInUse(string $slug, string $exceptId): bool
    {
        return Program::query()
            ->where('slug', $slug)
            ->where('id', '!=', $exceptId)
            ->exists();
    }
}
