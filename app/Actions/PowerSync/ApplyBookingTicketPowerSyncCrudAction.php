<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\BookingTickets\BookingTicketPatchData;
use App\Data\PowerSync\BookingTickets\BookingTicketPutData;
use App\Data\PowerSync\BookingTickets\BookingTicketPutPayloadResolver;
use App\Data\PowerSync\BookingTickets\BookingTicketResolvedPutData;
use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\PowerSync\DeletedRows;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\PowerSyncCrudType;
use App\PowerSync\UploadWarnings;
use App\Support\ArrivalDeadline;
use App\Support\Trips\TripSeatOccupancy;
use Carbon\CarbonImmutable;
use Illuminate\Support\Arr;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see BookingTicket} rows (booking_tickets upload type).
 *
 * Idempotent semantics: {@see PowerSyncCrudEntryData::OP_DELETE} is a no-op when the target row does not exist.
 * So is it when the {@see Booking} of the ticket is cancelled: the cancelled seat is still counted. A booking
 * cancelled with its trip still takes every change, to be complete when the trip is restored.
 *
 * @extends PowerSyncCrudAction<BookingTicketPutData, BookingTicketPatchData>
 */
final class ApplyBookingTicketPowerSyncCrudAction extends PowerSyncCrudAction
{
    public function __construct(
        private readonly ModifiedBookings $modifiedBookings,
        private readonly UploadWarnings $uploadWarnings,
    ) {}

    protected function tableName(): string
    {
        return 'booking_tickets';
    }

    protected function putDataClass(): string
    {
        return BookingTicketPutData::class;
    }

    protected function patchDataClass(): string
    {
        return BookingTicketPatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $bookingTicket = BookingTicket::query()->whereKey($id)->first();

        if ($bookingTicket === null) {
            return;
        }

        $booking = Booking::withTrashed()->whereKey($bookingTicket->booking_id)->first();
        if ($booking === null || ($booking->trashed() && ! $booking->isCancelledWithTrip())) {
            return;
        }

        $this->assertProgramManaged((string) $booking->program_id, $userId);
        $this->modifiedBookings->rememberBefore((string) $booking->getKey());
        $bookingTicket->delete();
    }

    /**
     * Only creates tickets. One that exists already is a creation sent again because its upload got no answer:
     * it stays as it is, whatever happened to it or to its booking meanwhile. One that was deleted since stays
     * deleted.
     *
     * @param  BookingTicketPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = BookingTicket::query()->whereKey($id)->first();

        if ($existing !== null) {
            $booking = Booking::withTrashed()->whereKey($existing->booking_id)->firstOrFail();
            $this->assertProgramManaged((string) $booking->program_id, $userId);
            $this->warnIfCancelledWithTrip($booking);

            return;
        }

        $resolved = BookingTicketResolvedPutData::validateAndCreate(BookingTicketPutPayloadResolver::resolve($dto));

        $booking = Booking::withTrashed()->whereKey($resolved->booking_id)->first();
        if ($booking === null) {
            throw ValidationException::withMessages([
                'data.booking_id' => __('Booking not found.'),
            ]);
        }

        $this->assertProgramManaged((string) $booking->program_id, $userId);

        // Before the ticket type is looked for: it may have been deleted too.
        if (DeletedRows::has(PowerSyncCrudType::BookingTickets, $id)) {
            return;
        }

        $this->assertBookingNotCancelled($booking);

        $ticketType = TicketType::query()->whereKey($resolved->ticket_type_id)->first();
        if ($ticketType === null) {
            throw ValidationException::withMessages([
                'data.ticket_type_id' => __('Ticket type not found.'),
            ]);
        }

        if ((string) $ticketType->program_id !== (string) $booking->program_id) {
            throw ValidationException::withMessages([
                'data.ticket_type_id' => __('Ticket type must belong to the booking program.'),
            ]);
        }

        $program = Program::query()->whereKey($booking->program_id)->first();
        $this->assertCustomQuestionAnswers($program, $resolved->custom_fields);

        $this->modifiedBookings->rememberBefore((string) $booking->getKey());

        $write = static fn (): BookingTicket => BookingTicket::query()->firstOrCreate(
            ['id' => $id],
            [
                'booking_id' => $resolved->booking_id,
                'ticket_type_id' => $resolved->ticket_type_id,
                'name' => $resolved->name,
                'email' => $resolved->email,
                'country' => $resolved->country,
                'custom_fields' => $resolved->custom_fields,
                'waiver_confirmation_id' => $resolved->waiver_confirmation_id,
            ],
        );

        if ($booking->trip_id === null) {
            $write();

            return;
        }

        TripSeatOccupancy::guard((string) $booking->trip_id, 'data', $write);

        // Read under the lock of the trip, which may have been cancelled after the booking was sent.
        $this->warnIfCancelledWithTrip($booking->refresh());
    }

    /**
     * @param  BookingTicketPatchData  $dto
     */
    protected function applyPatch(string $id, Data $dto, string $userId): void
    {
        $bookingTicket = BookingTicket::query()->whereKey($id)->firstOrFail();

        $booking = Booking::withTrashed()->whereKey($bookingTicket->booking_id)->firstOrFail();

        $this->assertProgramManaged((string) $booking->program_id, $userId);

        // Giving away the seat of a guest who had cancelled: it is free already.
        if ($booking->trashed() && Arr::except($dto->toArray(), 'released_at') === []) {
            return;
        }

        $this->assertBookingNotCancelled($booking);
        $this->modifiedBookings->rememberBefore((string) $booking->getKey());

        if (! ($dto->booking_id instanceof Optional)) {
            if ($dto->booking_id === null || $dto->booking_id === '') {
                throw ValidationException::withMessages([
                    'data.booking_id' => __('Booking is required.'),
                ]);
            }

            $nextBooking = Booking::withTrashed()->whereKey($dto->booking_id)->first();
            if ($nextBooking === null) {
                throw ValidationException::withMessages([
                    'data.booking_id' => __('Booking not found.'),
                ]);
            }

            $this->assertProgramUnchanged($booking->program_id, $nextBooking->program_id);
            $this->assertBookingNotCancelled($nextBooking);
            $bookingTicket->booking_id = $dto->booking_id;
            $booking = $nextBooking;
            $this->modifiedBookings->rememberBefore((string) $booking->getKey());
        }

        if (! ($dto->ticket_type_id instanceof Optional)) {
            if ($dto->ticket_type_id === null || $dto->ticket_type_id === '') {
                throw ValidationException::withMessages([
                    'data.ticket_type_id' => __('Ticket type is required.'),
                ]);
            }

            $ticketType = TicketType::query()->whereKey($dto->ticket_type_id)->first();
            if ($ticketType === null) {
                throw ValidationException::withMessages([
                    'data.ticket_type_id' => __('Ticket type not found.'),
                ]);
            }

            if ((string) $ticketType->program_id !== (string) $booking->program_id) {
                throw ValidationException::withMessages([
                    'data.ticket_type_id' => __('Ticket type must belong to the booking program.'),
                ]);
            }

            $bookingTicket->ticket_type_id = $dto->ticket_type_id;
        }

        if (! ($dto->name instanceof Optional)) {
            if ($dto->name === null || $dto->name === '') {
                throw ValidationException::withMessages([
                    'data.name' => __('Name is required.'),
                ]);
            }
            $bookingTicket->name = $dto->name;
        }

        if (! ($dto->email instanceof Optional)) {
            $bookingTicket->email = $dto->email === null || trim((string) $dto->email) === ''
                ? null
                : trim((string) $dto->email);
        }

        if (! ($dto->country instanceof Optional)) {
            if ($dto->country === null) {
                throw ValidationException::withMessages([
                    'data.country' => __('Country is required.'),
                ]);
            }
            $bookingTicket->country = $dto->country;
        }

        if (! ($dto->custom_fields instanceof Optional)) {
            $bookingTicket->custom_fields = $this->normalizeCustomFields($dto->custom_fields);
        }

        if (! ($dto->waiver_confirmation_id instanceof Optional)) {
            $bookingTicket->waiver_confirmation_id = $dto->waiver_confirmation_id;
        }

        $takesSeatBack = false;

        if (! ($dto->released_at instanceof Optional)) {
            $releasedAt = $dto->released_at === null ? null : CarbonImmutable::parse($dto->released_at);

            if ($releasedAt === null || $this->isReleaseOpen($booking, $releasedAt)) {
                $takesSeatBack = $releasedAt === null && $bookingTicket->released_at !== null;
                $bookingTicket->released_at = $releasedAt;
            }
        }

        if ($takesSeatBack && $booking->trip_id !== null) {
            TripSeatOccupancy::guard(
                (string) $booking->trip_id,
                'data.released_at',
                static fn (): bool => $bookingTicket->save(),
            );
        } else {
            $bookingTicket->save();
        }

        // Giving a seat away happens on the dock: it is not a change to announce to the guest.
        if (Arr::except($bookingTicket->getChanges(), ['released_at', 'updated_at']) !== []) {
            $this->modifiedBookings->add($booking);
        }

        $this->warnIfCancelledWithTrip($booking);
    }

    private function warnIfCancelledWithTrip(Booking $booking): void
    {
        if ($booking->isCancelledWithTrip()) {
            $this->uploadWarnings->addCancelledWithTrip($booking);
        }
    }

    /**
     * Seats are only given away from the arrival deadline on. Before the deadline of its trip, a release
     * was made for another one: the guest moved their booking, and a device offline did not know.
     */
    private function isReleaseOpen(Booking $booking, CarbonImmutable $releasedAt): bool
    {
        $departure = $booking->trip()->first()?->scheduled_departure_at;

        return $departure === null || $releasedAt->gte(ArrivalDeadline::forDeparture($departure));
    }

    /**
     * @param  array<string, mixed>  $customFields
     */
    private function assertCustomQuestionAnswers(?Program $program, array $customFields): void
    {
        if ($program === null) {
            return;
        }

        $configuredQuestions = collect($program->booking_questions ?? [])
            ->map(static fn ($question): string => trim((string) $question))
            ->filter(static fn (string $question): bool => $question !== '')
            ->values()
            ->all();

        foreach ($configuredQuestions as $question) {
            $answer = trim((string) ($customFields[$question] ?? ''));
            if ($answer === '') {
                throw ValidationException::withMessages([
                    'data.custom_fields' => __('Answers are required for all configured booking questions.'),
                ]);
            }
        }
    }

    private function assertBookingNotCancelled(Booking $booking): void
    {
        if ($booking->trashed() && ! $booking->isCancelledWithTrip()) {
            throw ValidationException::withMessages([
                'booking' => __('This booking has been cancelled and cannot be modified.'),
            ]);
        }
    }

    /**
     * @param  array<string, mixed>|string|null  $rawFields
     * @return array<string, mixed>
     */
    private function normalizeCustomFields(array|string|null $rawFields): array
    {
        if (is_array($rawFields)) {
            return $rawFields;
        }

        if ($rawFields === null || $rawFields === '') {
            return [];
        }

        $decoded = json_decode($rawFields, true);
        if (! is_array($decoded)) {
            throw ValidationException::withMessages([
                'data.custom_fields' => __('Custom fields must be a valid JSON object.'),
            ]);
        }

        return $decoded;
    }
}
