<?php

namespace App\Actions\PowerSync;

use App\Actions\PowerSync\Concerns\ReplacesBanner;
use App\Data\PowerSync\Programs\ProgramPatchData;
use App\Data\PowerSync\Programs\ProgramPutData;
use App\Data\PowerSync\Programs\ProgramPutPayloadResolver;
use App\Data\PowerSync\Programs\ProgramResolvedPutData;
use App\Data\PowerSync\Values\SlugNormalizer;
use App\Enums\ProgramRole;
use App\Enums\VoyageStatus;
use App\Models\Program;
use App\Models\User;
use App\Models\Voyage;
use App\Support\BookingQuestions;
use App\Support\Bookings\BookingLock;
use App\Support\ProgramTimezone;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use Illuminate\Auth\Access\AuthorizationException;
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

    protected function tableName(): string
    {
        return 'programs';
    }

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
                'Guests are on board the departure of :day at :time. In “Voyages”, mark its arrival, or delete it if it never left. Then delete the program again.|Guests are on board :count departures, the first on :day at :time. In “Voyages”, mark their arrival, or delete those that never left. Then delete the program again.',
                $departures->count(),
                [
                    'day' => ProgramTimezone::formatDay($first, app()->getLocale(), $program),
                    'time' => ProgramTimezone::formatTime($first, app()->getLocale(), $program),
                ],
            )],
        ]);
    }

    /**
     * @param  ProgramPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = Program::query()->whereKey($id)->first();

        if ($existing !== null) {
            $this->ensureUserManagesProgram($existing, $userId);
        }

        $previousBannerKey = $existing?->banner_object_key;

        $merged = ProgramPutPayloadResolver::resolve($dto, $existing);
        $resolved = ProgramResolvedPutData::validateAndCreate($merged);
        BookingQuestions::ensureWithinLimits(
            $resolved->booking_questions,
            ProgramPutPayloadResolver::normalizeBookingQuestions($existing?->booking_questions),
        );

        $attributes = [
            'name' => $resolved->name,
            'description' => $resolved->description,
            'theme_color' => $resolved->theme_color,
            'is_active' => $resolved->is_active,
            'slug' => $this->assignUniqueSlug((string) $id, $resolved->base_slug),
            'start_date' => $resolved->start_date,
            'end_date' => $resolved->end_date,
            'line_1' => $resolved->line_1,
            'line_2' => $resolved->line_2,
            'city' => $resolved->city,
            'postal_code' => $resolved->postal_code,
            'country' => $resolved->country,
            'timezone' => $resolved->timezone,
            'email_signature' => $resolved->email_signature,
            'booking_questions' => $resolved->booking_questions,
            ...$this->bannerAttributes($resolved, $id, $previousBannerKey),
        ];

        Program::query()->updateOrCreate(
            ['id' => $id],
            $attributes,
        );

        if ($existing === null) {
            Program::query()->whereKey($id)->first()?->users()->syncWithoutDetaching([
                $userId => ['role' => ProgramRole::Owner->value],
            ]);
        }

        $this->deleteReplacedBanner($previousBannerKey, $resolved->banner_object_key);
    }

    /**
     * @param  ProgramPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $program = Program::query()->whereKey($id)->firstOrFail();

        $this->ensureUserManagesProgram($program, $userId);

        $previousBannerKey = $program->banner_object_key;

        if (! ($patch->name instanceof Optional) && $patch->name !== null && $patch->name !== '') {
            $program->name = $patch->name;
        }

        if (! ($patch->description instanceof Optional)) {
            $program->description = $patch->description;
        }

        if (! ($patch->theme_color instanceof Optional) && $patch->theme_color !== null) {
            $program->theme_color = $patch->theme_color;
        }

        if (! ($patch->is_active instanceof Optional) && $patch->is_active !== null) {
            $program->is_active = (bool) $patch->is_active;
        }

        if (! ($patch->slug instanceof Optional) && $patch->slug !== null) {
            $proposed = $patch->slug;
            $base = $proposed !== '' ? $proposed : (SlugNormalizer::normalize($program->name) ?? 'program');
            $program->slug = $this->assignUniqueSlug((string) $id, $base);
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

        if (! ($patch->timezone instanceof Optional) && $patch->timezone !== null && $patch->timezone !== '') {
            $program->timezone = $patch->timezone;
        }

        if (! ($patch->booking_questions instanceof Optional)) {
            $bookingQuestions = ProgramPutPayloadResolver::normalizeBookingQuestions($patch->booking_questions);
            BookingQuestions::ensureWithinLimits(
                $bookingQuestions,
                ProgramPutPayloadResolver::normalizeBookingQuestions($program->booking_questions),
            );
            $program->booking_questions = $bookingQuestions;
        }

        if (! ($patch->email_signature instanceof Optional)) {
            $program->email_signature = $patch->email_signature;
        }

        if (! ($patch->start_date instanceof Optional) && $patch->start_date !== null && $patch->start_date !== '') {
            $program->start_date = CarbonImmutable::parse($patch->start_date)->startOfDay();
        }

        if (! ($patch->end_date instanceof Optional) && $patch->end_date !== null && $patch->end_date !== '') {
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
