<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\TemplateDayDates\TemplateDayDatePatchData;
use App\Data\PowerSync\TemplateDayDates\TemplateDayDatePutData;
use App\Models\TemplateDay;
use App\Models\TemplateDayDate;
use Carbon\CarbonImmutable;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * @extends PowerSyncCrudAction<TemplateDayDatePutData, TemplateDayDatePatchData>
 */
final class ApplyTemplateDayDatePowerSyncCrudAction extends PowerSyncCrudAction
{
    protected function tableName(): string
    {
        return 'template_day_dates';
    }

    protected function putDataClass(): string
    {
        return TemplateDayDatePutData::class;
    }

    protected function patchDataClass(): string
    {
        return TemplateDayDatePatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $dateRow = TemplateDayDate::query()->whereKey($id)->first();

        if ($dateRow === null) {
            return;
        }

        $this->assertProgramManaged($dateRow->program_id, $userId);

        $dateRow->delete();
    }

    protected function patchesExistingRow(string $id): bool
    {
        return TemplateDayDate::query()->whereKey($id)->exists();
    }

    /**
     * @param  TemplateDayDatePutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $this->assertFilled('template_day_id', $dto->template_day_id, __('Template day is required.'));
        $this->assertFilled('service_date', $dto->service_date, __('Service date is required.'));

        $programId = (string) TemplateDay::query()->whereKey($dto->template_day_id)->value('program_id');

        if ($dto->program_id !== null && $dto->program_id !== $programId) {
            throw ValidationException::withMessages([
                'data.program_id' => __('Program must match the template day program.'),
            ]);
        }

        $this->assertProgramManaged($programId, $userId);

        $serviceDate = CarbonImmutable::parse($dto->service_date)->startOfDay();
        $this->assertUniqueTemplateDayDate($id, $dto->template_day_id, $serviceDate);

        TemplateDayDate::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $programId,
                'template_day_id' => $dto->template_day_id,
                'service_date' => $serviceDate->toDateString(),
            ],
        );
    }

    /**
     * @param  TemplateDayDatePatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $dateRow = TemplateDayDate::query()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged($dateRow->program_id, $userId);

        if (! ($patch->program_id instanceof Optional)) {
            $this->assertProgramUnchanged($dateRow->program_id, $patch->program_id);
        }

        $templateDayId = (string) $dateRow->template_day_id;

        if (! ($patch->template_day_id instanceof Optional)) {
            $incoming = $patch->template_day_id;
            if ($incoming !== null && $incoming !== $templateDayId) {
                $templateDay = TemplateDay::query()->whereKey($incoming)->first();

                if ($templateDay === null || (string) $templateDay->program_id !== (string) $dateRow->program_id) {
                    throw new AuthorizationException;
                }

                $templateDayId = $incoming;
            }
        }

        $serviceDate = CarbonImmutable::parse((string) $dateRow->service_date)->startOfDay();

        if (! ($patch->service_date instanceof Optional)) {
            if ($patch->service_date !== null) {
                $serviceDate = CarbonImmutable::parse((string) $patch->service_date)->startOfDay();
            }
        }

        $this->assertUniqueTemplateDayDate($id, $templateDayId, $serviceDate);

        if (! ($patch->template_day_id instanceof Optional) && $patch->template_day_id !== null) {
            $dateRow->template_day_id = $templateDayId;
        }

        if (! ($patch->service_date instanceof Optional)) {
            $dateRow->service_date = $serviceDate;
        }

        $dateRow->save();
    }

    private function assertUniqueTemplateDayDate(string $id, string $templateDayId, CarbonImmutable $serviceDate): void
    {
        $exists = TemplateDayDate::query()
            ->where('template_day_id', $templateDayId)
            ->whereDate('service_date', $serviceDate->toDateString())
            ->where('id', '!=', $id)
            ->exists();

        if ($exists) {
            throw ValidationException::withMessages([
                'data.service_date' => __('This template day already has an entry for this date.'),
            ]);
        }
    }
}
