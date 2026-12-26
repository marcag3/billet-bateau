<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\TicketTypes\TicketTypePatchData;
use App\Data\PowerSync\TicketTypes\TicketTypePutData;
use App\Models\TicketType;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see TicketType} rows (ticket_types upload type).
 *
 * Idempotent semantics: {@see PowerSyncCrudEntryData::OP_PATCH} and {@see PowerSyncCrudEntryData::OP_DELETE}
 * no-op when the target row does not exist (offline client retries safe).
 *
 * @extends PowerSyncCrudAction<TicketTypePutData, TicketTypePatchData>
 */
final class ApplyTicketTypePowerSyncCrudAction extends PowerSyncCrudAction
{
    protected function tableName(): string
    {
        return 'ticket_types';
    }

    protected function putDataClass(): string
    {
        return TicketTypePutData::class;
    }

    protected function patchDataClass(): string
    {
        return TicketTypePatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $ticketType = TicketType::query()->whereKey($id)->first();

        if ($ticketType === null) {
            return;
        }

        $this->assertProgramManaged((string) $ticketType->program_id, $userId);

        if ($ticketType->bookingTickets()->exists()) {
            throw ValidationException::withMessages([
                'id' => __('Cannot delete a ticket type that is still used by booking tickets.'),
            ]);
        }

        $ticketType->delete();
    }

    protected function patchesExistingRow(string $id): bool
    {
        return TicketType::query()->whereKey($id)->exists();
    }

    /**
     * @param  TicketTypePutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $this->assertFilled('program_id', $dto->program_id, __('Program is required.'));
        $this->assertFilled('title', $dto->title, __('Title is required.'));

        $minPerPurchase = $dto->min_per_purchase ?? 0;

        $this->assertProgramManaged($dto->program_id, $userId);
        $this->assertPurchaseLimits($minPerPurchase, $dto->max_per_purchase);
        $this->assertDependencyConfiguration(
            ticketTypeId: $id,
            programId: $dto->program_id,
            dependsOnTicketTypeId: $dto->depends_on_ticket_type_id,
            maxPerReferenceTicket: $dto->max_per_reference_ticket,
        );

        TicketType::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $dto->program_id,
                'title' => $dto->title,
                'price_cents' => $dto->price_cents,
                'is_pay_what_you_can' => $dto->is_pay_what_you_can ?? false,
                'min_per_purchase' => $minPerPurchase,
                'max_per_purchase' => $dto->max_per_purchase,
                'depends_on_ticket_type_id' => $dto->depends_on_ticket_type_id,
                'max_per_reference_ticket' => $dto->max_per_reference_ticket,
            ],
        );
    }

    /**
     * @param  TicketTypePatchData  $dto
     */
    protected function applyPatch(string $id, Data $dto, string $userId): void
    {
        $ticketType = TicketType::query()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged((string) $ticketType->program_id, $userId);

        if (! ($dto->program_id instanceof Optional)) {
            if ($dto->program_id !== null && $dto->program_id !== (string) $ticketType->program_id) {
                throw new AuthorizationException;
            }
        }

        if (! ($dto->title instanceof Optional)) {
            if ($dto->title === null || $dto->title === '') {
                throw ValidationException::withMessages([
                    'data.title' => __('Title is required.'),
                ]);
            }
            $ticketType->title = $dto->title;
        }

        if (! ($dto->price_cents instanceof Optional)) {
            $ticketType->price_cents = $dto->price_cents;
        }

        if (! ($dto->is_pay_what_you_can instanceof Optional)) {
            $ticketType->is_pay_what_you_can = (bool) $dto->is_pay_what_you_can;
        }

        if (! ($dto->min_per_purchase instanceof Optional)) {
            $ticketType->min_per_purchase = $dto->min_per_purchase ?? 0;
        }

        if (! ($dto->max_per_purchase instanceof Optional)) {
            $ticketType->max_per_purchase = $dto->max_per_purchase;
        }

        if (! ($dto->depends_on_ticket_type_id instanceof Optional)) {
            $ticketType->depends_on_ticket_type_id = $dto->depends_on_ticket_type_id !== null && $dto->depends_on_ticket_type_id !== ''
                ? (string) $dto->depends_on_ticket_type_id
                : null;
        }

        if (! ($dto->max_per_reference_ticket instanceof Optional)) {
            $ticketType->max_per_reference_ticket = $dto->max_per_reference_ticket;
        }

        $this->assertPurchaseLimits($ticketType->min_per_purchase, $ticketType->max_per_purchase);

        $this->assertDependencyConfiguration(
            ticketTypeId: (string) $ticketType->getKey(),
            programId: (string) $ticketType->program_id,
            dependsOnTicketTypeId: $ticketType->depends_on_ticket_type_id,
            maxPerReferenceTicket: $ticketType->max_per_reference_ticket,
        );

        $ticketType->save();
    }

    private function assertPurchaseLimits(int $min, ?int $max): void
    {
        if ($max !== null && $max < $min) {
            throw ValidationException::withMessages([
                'data.max_per_purchase' => __('Max per purchase must be greater than or equal to min per purchase.'),
            ]);
        }
    }

    private function assertDependencyConfiguration(
        string $ticketTypeId,
        string $programId,
        ?string $dependsOnTicketTypeId,
        ?int $maxPerReferenceTicket,
    ): void {
        $hasDependsOn = $dependsOnTicketTypeId !== null && $dependsOnTicketTypeId !== '';
        $hasMaxPerReference = $maxPerReferenceTicket !== null;

        if ($hasDependsOn !== $hasMaxPerReference) {
            throw ValidationException::withMessages([
                'data.depends_on_ticket_type_id' => __('Reference ticket type and max per reference must both be set or both be empty.'),
            ]);
        }

        if (! $hasDependsOn) {
            return;
        }

        if ($dependsOnTicketTypeId === $ticketTypeId) {
            throw ValidationException::withMessages([
                'data.depends_on_ticket_type_id' => __('A ticket type cannot depend on itself.'),
            ]);
        }

        $referenceTicketType = TicketType::query()
            ->whereKey($dependsOnTicketTypeId)
            ->where('program_id', $programId)
            ->first();

        if ($referenceTicketType === null) {
            throw ValidationException::withMessages([
                'data.depends_on_ticket_type_id' => __('The selected reference ticket type is not valid for this program.'),
            ]);
        }
    }
}
