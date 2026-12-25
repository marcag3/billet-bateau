<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\TemplateDaySlots\TemplateDaySlotPatchData;
use App\Data\PowerSync\TemplateDaySlots\TemplateDaySlotPutData;
use App\Data\PowerSync\TemplateDaySlots\TemplateDaySlotPutPayloadResolver;
use App\Data\PowerSync\TemplateDaySlots\TemplateDaySlotResolvedPutData;
use App\Data\PowerSync\Values\TicketSetupParser;
use App\Models\Product;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\WaterRoute;
use App\PowerSync\UploadWarnings;
use Illuminate\Auth\Access\AuthorizationException;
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

    /**
     * @param  TemplateDaySlotPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = TemplateDaySlot::query()->whereKey($id)->first();

        $templateDayIdFromData = $dto->template_day_id instanceof Optional
            ? null
            : $dto->template_day_id;

        if ($existing !== null) {
            $templateDayId = (string) $existing->template_day_id;
            if ($templateDayIdFromData !== null && $templateDayIdFromData !== $templateDayId) {
                $this->assertTemplateDayMoveAllowed($templateDayId, $templateDayIdFromData);
                $templateDayId = $templateDayIdFromData;
            }
        } else {
            $templateDayId = $templateDayIdFromData;
            if ($templateDayId === null) {
                throw ValidationException::withMessages([
                    'data.template_day_id' => __('Template day is required.'),
                ]);
            }
        }

        $programId = $this->programIdForTemplateDayId($templateDayId);
        if ($programId === null) {
            throw ValidationException::withMessages([
                'data.template_day_id' => __('Template day is required.'),
            ]);
        }

        $this->assertProgramManaged($programId, $userId);

        $merged = TemplateDaySlotPutPayloadResolver::resolve($dto, $existing);
        $resolved = TemplateDaySlotResolvedPutData::validateAndCreate($merged);

        $this->assertWaterRouteBelongsToProgram($resolved->water_route_id, $programId);
        $this->assertBoatTypeBelongsToProgram($resolved->boat_type_id, $programId);

        $productId = $dto->product_id instanceof Optional
            ? $existing->product_id ?? $this->matchingProductId(
                $programId,
                $resolved->capacity,
                $resolved->boat_type_id,
                $resolved->water_route_id,
            )
            : $this->chosenProductId($dto->product_id, $programId);

        TemplateDaySlot::query()->updateOrCreate(
            ['id' => $id],
            [
                'template_day_id' => $templateDayId,
                'product_id' => $productId,
                'sort_order' => $resolved->sort_order,
                'departure_time' => $resolved->departure_time,
                'capacity' => $resolved->capacity,
                'boat_type_id' => $resolved->boat_type_id,
                'water_route_id' => $resolved->water_route_id,
                'internal_notes' => $resolved->internal_notes,
                'ticket_setup' => $resolved->ticket_setup,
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
        if ($programId === null) {
            throw new AuthorizationException;
        }

        $this->assertProgramManaged($programId, $userId);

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

    private function assertTemplateDayMoveAllowed(string $fromTemplateDayId, string $toTemplateDayId): void
    {
        $fromProgram = $this->programIdForTemplateDayId($fromTemplateDayId);
        $toProgram = $this->programIdForTemplateDayId($toTemplateDayId);

        if ($fromProgram === null || $toProgram === null || $fromProgram !== $toProgram) {
            throw new AuthorizationException;
        }
    }

    private function programIdForTemplateDayId(string $templateDayId): ?string
    {
        $programId = TemplateDay::query()->whereKey($templateDayId)->value('program_id');

        return $programId !== null ? (string) $programId : null;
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

    private function assertWaterRouteBelongsToProgram(?string $waterRouteId, string $programId): void
    {
        if ($waterRouteId === null) {
            return;
        }

        $route = WaterRoute::query()->whereKey($waterRouteId)->first();

        if ($route === null || (string) $route->program_id !== $programId) {
            throw ValidationException::withMessages([
                'data.water_route_id' => __('Water route must belong to the same program.'),
            ]);
        }
    }
}
