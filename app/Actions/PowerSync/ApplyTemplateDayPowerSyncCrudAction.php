<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\TemplateDays\TemplateDayPatchData;
use App\Data\PowerSync\TemplateDays\TemplateDayPutData;
use App\Models\TemplateDay;
use Illuminate\Auth\Access\AuthorizationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * @extends PowerSyncCrudAction<TemplateDayPutData, TemplateDayPatchData>
 */
final class ApplyTemplateDayPowerSyncCrudAction extends PowerSyncCrudAction
{
    protected function tableName(): string
    {
        return 'template_days';
    }

    protected function putDataClass(): string
    {
        return TemplateDayPutData::class;
    }

    protected function patchDataClass(): string
    {
        return TemplateDayPatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $templateDay = TemplateDay::query()->whereKey($id)->first();

        if ($templateDay === null) {
            return;
        }

        $this->assertProgramManaged($templateDay->program_id, $userId);

        $templateDay->delete();
    }

    protected function patchesExistingRow(string $id): bool
    {
        return TemplateDay::query()->whereKey($id)->exists();
    }

    /**
     * @param  TemplateDayPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $this->assertFilled('program_id', $dto->program_id, __('Program is required.'));

        $this->assertProgramManaged($dto->program_id, $userId);

        TemplateDay::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $dto->program_id,
                'name' => $dto->name,
            ],
        );
    }

    /**
     * @param  TemplateDayPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $templateDay = TemplateDay::query()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged($templateDay->program_id, $userId);

        if (! ($patch->program_id instanceof Optional)) {
            $incoming = $patch->program_id;
            if ($incoming !== null && $incoming !== (string) $templateDay->program_id) {
                throw new AuthorizationException;
            }
        }

        if (! ($patch->name instanceof Optional)) {
            if ($patch->name !== null && $patch->name !== '') {
                $templateDay->name = $patch->name;
            }
        }

        $templateDay->save();
    }
}
