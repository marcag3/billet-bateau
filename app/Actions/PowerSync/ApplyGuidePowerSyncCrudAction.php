<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\Guides\GuidePatchData;
use App\Data\PowerSync\Guides\GuidePutData;
use App\Models\Guide;
use App\Models\Program;
use App\PowerSync\UploadWarnings;
use Carbon\CarbonImmutable;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * @extends PowerSyncCrudAction<GuidePutData, GuidePatchData>
 */
final class ApplyGuidePowerSyncCrudAction extends PowerSyncCrudAction
{
    public function __construct(private readonly UploadWarnings $uploadWarnings) {}

    protected function putDataClass(): string
    {
        return GuidePutData::class;
    }

    protected function patchDataClass(): string
    {
        return GuidePatchData::class;
    }

    /**
     * Retires it: the departures that have it keep it, those made offline meanwhile too. Only an app not updated yet
     * deletes one.
     */
    protected function applyDelete(string $id, string $userId): void
    {
        $guide = Guide::query()->whereKey($id)->first();

        if ($guide === null) {
            return;
        }

        $this->assertProgramManaged((string) $guide->program_id, $userId);

        $guide->retired_at ??= now();
        $guide->save();
        $this->uploadWarnings->add(__('This guide is not deleted, because voyages may have them. They are out of service instead.'));
    }

    protected function patchesExistingRow(string $id): bool
    {
        return Guide::query()->whereKey($id)->exists();
    }

    /**
     * @param  GuidePutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $this->assertProgramManaged($dto->program_id, $userId);
        $this->assertStaffUserBelongsToProgram($dto->staff_user_id, $dto->program_id);

        Guide::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $dto->program_id,
                'name' => $dto->name,
                'staff_user_id' => $dto->staff_user_id,
                'retired_at' => $dto->retired_at,
            ],
        );
    }

    /**
     * @param  GuidePatchData  $dto
     */
    protected function applyPatch(string $id, Data $dto, string $userId): void
    {
        $guide = Guide::query()->whereKey($id)->firstOrFail();

        $programId = (string) $guide->program_id;
        $this->assertProgramManaged($programId, $userId);

        if (! ($dto->program_id instanceof Optional)) {
            $this->assertProgramUnchanged($programId, $dto->program_id);
        }

        if (! ($dto->name instanceof Optional)) {
            $guide->name = $dto->name;
        }

        if (! ($dto->staff_user_id instanceof Optional)) {
            $this->assertStaffUserBelongsToProgram($dto->staff_user_id, $programId);
            $guide->staff_user_id = $dto->staff_user_id;
        }

        if (! ($dto->retired_at instanceof Optional)) {
            $guide->retired_at = $dto->retired_at === null ? null : CarbonImmutable::parse($dto->retired_at);
        }

        $guide->save();
    }

    private function assertStaffUserBelongsToProgram(?string $staffUserId, string $programId): void
    {
        if ($staffUserId === null) {
            return;
        }

        $program = Program::query()->whereKey($programId)->first();

        if ($program === null || ! $program->userCanManage($staffUserId)) {
            throw ValidationException::withMessages([
                'data.staff_user_id' => __('The staff member must belong to this program.'),
            ]);
        }
    }
}
