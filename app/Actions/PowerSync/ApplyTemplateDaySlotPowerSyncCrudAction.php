<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\TemplateDaySlots\TemplateDaySlotPatchData;
use App\Data\PowerSync\TemplateDaySlots\TemplateDaySlotPutData;
use App\Data\PowerSync\Values\TicketSetupParser;
use App\Models\Product;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\PowerSync\UploadWarnings;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * @extends PowerSyncCrudAction<TemplateDaySlotPutData, TemplateDaySlotPatchData>
 */
final class ApplyTemplateDaySlotPowerSyncCrudAction extends PowerSyncCrudAction
{
    public function __construct(private readonly UploadWarnings $uploadWarnings) {}

    protected function tableName(): string
    {
        return 'template_day_slots';
    }

    protected function putDataClass(): string
    {
        return TemplateDaySlotPutData::class;
    }

    protected function patchDataClass(): string
    {
        return TemplateDaySlotPatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $slot = TemplateDaySlot::query()->whereKey($id)->first();

        if ($slot === null) {
            return;
        }

        $programId = $this->programIdForTemplateDayId((string) $slot->template_day_id);
        $this->assertProgramManaged($programId, $userId);

        $slot->delete();
    }

    protected function patchesExistingRow(string $id): bool
    {
        return TemplateDaySlot::query()->whereKey($id)->exists();
    }

    /**
     * @param  TemplateDaySlotPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $programId = $this->programIdForTemplateDayId($dto->template_day_id);
        $this->assertProgramManaged($programId, $userId);
        $this->assertWaterRouteBelongsToProgram($dto->water_route_id, $programId);
        $this->assertBoatTypeBelongsToProgram($dto->boat_type_id, $programId);

        $productId = $dto->product_id instanceof Optional
            ? $this->matchingProductId($programId, $dto->capacity, $dto->boat_type_id, $dto->water_route_id)
            : $this->chosenProductId($dto->product_id, $programId);

        TemplateDaySlot::query()->updateOrCreate(
            ['id' => $id],
            [
                'template_day_id' => $dto->template_day_id,
                'product_id' => $productId,
                'sort_order' => $dto->sort_order,
                'departure_time' => $dto->departure_time,
                'capacity' => $dto->capacity,
                'boat_type_id' => $dto->boat_type_id,
                'water_route_id' => $dto->water_route_id,
                'internal_notes' => $dto->internal_notes,
                'ticket_setup' => TicketSetupParser::parse($dto->ticket_setup),
            ],
        );
    }

    /**
     * @param  TemplateDaySlotPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $slot = TemplateDaySlot::query()->whereKey($id)->firstOrFail();

        $programId = $this->programIdForTemplateDayId((string) $slot->template_day_id);

        $this->assertProgramManaged($programId, $userId);

        if (! ($patch->template_day_id instanceof Optional)) {
            $this->assertProgramUnchanged($programId, $this->programIdForTemplateDayId($patch->template_day_id));
            $slot->template_day_id = $patch->template_day_id;
        }

        if (! ($patch->sort_order instanceof Optional)) {
            $slot->sort_order = $patch->sort_order;
        }

        if (! ($patch->departure_time instanceof Optional)) {
            $slot->departure_time = $patch->departure_time;
        }

        if (! ($patch->capacity instanceof Optional)) {
            $slot->capacity = $patch->capacity;
        }

        if (! ($patch->boat_type_id instanceof Optional)) {
            $this->assertBoatTypeBelongsToProgram($patch->boat_type_id, $programId);
            $slot->boat_type_id = $patch->boat_type_id;
        }

        if (! ($patch->water_route_id instanceof Optional)) {
            $this->assertWaterRouteBelongsToProgram($patch->water_route_id, $programId);
            $slot->water_route_id = $patch->water_route_id;
        }

        if (! ($patch->internal_notes instanceof Optional)) {
            $slot->internal_notes = $patch->internal_notes;
        }

        if (! ($patch->ticket_setup instanceof Optional)) {
            $slot->ticket_setup = TicketSetupParser::parse($patch->ticket_setup);
        }

        if (! ($patch->product_id instanceof Optional)) {
            $slot->product_id = $this->chosenProductId($patch->product_id, $programId);
        } elseif ($slot->isDirty(['capacity', 'boat_type_id', 'water_route_id'])) {
            $slot->product_id = $this->matchingProductId(
                $programId,
                $slot->capacity,
                $slot->boat_type_id,
                $slot->water_route_id,
            );
        }

        $slot->save();
    }

    private function programIdForTemplateDayId(string $templateDayId): string
    {
        return (string) TemplateDay::query()->whereKey($templateDayId)->valueOrFail('program_id');
    }

    /**
     * A product deleted while the write was in the queue leaves the slot without one, rather than losing the slot.
     *
     * @throws ValidationException
     */
    private function chosenProductId(?string $productId, string $programId): ?string
    {
        if ($productId === null) {
            return null;
        }

        $product = Product::query()->whereKey($productId)->first();

        if ($product === null) {
            $this->uploadWarnings->add(__('The product of this slot no longer exists. Choose another one in the template day.'));

            return null;
        }

        if ((string) $product->program_id !== $programId) {
            throw ValidationException::withMessages([
                'data.product_id' => __('Product must belong to the same program.'),
            ]);
        }

        return $productId;
    }

    /**
     * For the writes queued before slots had a product: the one that the app picked for them at the time, the
     * first by id, which it sorts without regard to case.
     */
    private function matchingProductId(string $programId, int $capacity, ?string $boatTypeId, ?string $waterRouteId): ?string
    {
        return Product::query()
            ->where('program_id', $programId)
            ->where('capacity', $capacity)
            ->where('boat_type_id', $boatTypeId)
            ->where('water_route_id', $waterRouteId)
            ->orderByRaw('lower(id)')
            ->value('id');
    }
}
