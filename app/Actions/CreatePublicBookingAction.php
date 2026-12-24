<?php

namespace App\Actions;

use App\Data\Programs\PublicBookingCreatedData;
use App\Data\Programs\PublicBookingStoreData;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Support\AppLocale;
use App\Support\Trips\TripSeatOccupancy;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class CreatePublicBookingAction
{
    /**
     * The booking is confirmed right away for a customer signed in with the same email address.
     * Otherwise it is on hold until the guest confirms the address.
     *
     * @throws ValidationException
     */
    public function handle(Program $program, PublicBookingStoreData $data, ?Customer $signedInCustomer = null): PublicBookingCreatedData
    {
        $email = Customer::normalizeEmail($data->contact_email);
        $customer = $signedInCustomer?->email === $email ? $signedInCustomer : null;

        $booking = DB::transaction(function () use ($program, $data, $email, $customer): Booking {
            $this->assertCanBookAgain($email, $data->locale);

            /** @var array<string, int> $normalizedQuantities */
            $normalizedQuantities = [];
            foreach ($data->ticket_quantities as $typeId => $quantity) {
                $normalizedQuantities[(string) $typeId] = (int) $quantity;
            }

            $trip = Trip::query()
                ->where('program_id', $program->getKey())
                ->whereKey($data->trip_id)
                ->with('product')
                ->lockForUpdate()
                ->first();

            if ($trip === null) {
                throw ValidationException::withMessages([
                    'trip_id' => [__('The selected trip is not available for this program.')],
                ]);
            }

            if (! $trip->isPubliclyBookable()) {
                throw ValidationException::withMessages([
                    'trip_id' => [__('This trip is no longer available for booking.')],
                ]);
            }

            $product = $trip->product;
            if ($product === null) {
                throw ValidationException::withMessages([
                    'trip_id' => [__('The selected trip is not available for this program.')],
                ]);
            }

            $nonZeroQuantities = array_filter(
                $normalizedQuantities,
                static fn (int $quantity): bool => $quantity > 0,
            );

            if ($nonZeroQuantities === []) {
                throw ValidationException::withMessages([
                    'ticket_quantities' => [__('Select at least one ticket.')],
                ]);
            }

            foreach (array_keys($normalizedQuantities) as $ticketTypeId) {
                if (! Str::isUlid((string) $ticketTypeId)) {
                    throw ValidationException::withMessages([
                        'ticket_quantities' => [__('Invalid ticket selection.')],
                    ]);
                }
            }

            $requestedTypeIds = array_keys($nonZeroQuantities);

            /** @var Collection<string, TicketType> $ticketTypes */
            $ticketTypes = TicketType::query()
                ->where('program_id', $program->getKey())
                ->whereIn('id', $requestedTypeIds)
                ->get()
                ->keyBy(static fn (TicketType $t): string => (string) $t->getKey());

            if ($ticketTypes->count() !== count($requestedTypeIds)) {
                throw ValidationException::withMessages([
                    'ticket_quantities' => [__('One or more ticket types are not valid for this program.')],
                ]);
            }

            $totalTickets = array_sum($nonZeroQuantities);

            foreach ($nonZeroQuantities as $ticketTypeId => $quantity) {
                /** @var TicketType $ticketType */
                $ticketType = $ticketTypes->get((string) $ticketTypeId);
                if ($quantity < $ticketType->min_per_purchase) {
                    throw ValidationException::withMessages([
                        "ticket_quantities.{$ticketTypeId}" => [__('You must select at least :min tickets for :title.', [
                            'min' => $ticketType->min_per_purchase,
                            'title' => $ticketType->title,
                        ])],
                    ]);
                }

                if ($ticketType->max_per_purchase !== null && $quantity > $ticketType->max_per_purchase) {
                    throw ValidationException::withMessages([
                        "ticket_quantities.{$ticketTypeId}" => [__('You may select at most :max tickets for :title.', [
                            'max' => $ticketType->max_per_purchase,
                            'title' => $ticketType->title,
                        ])],
                    ]);
                }
            }

            $this->assertTicketDependencyConstraints($normalizedQuantities, $ticketTypes);

            $configuredQuestions = collect($program->booking_questions ?? [])
                ->map(static fn ($question): string => trim((string) $question))
                ->filter(static fn (string $question): bool => $question !== '')
                ->values()
                ->all();

            $providedAnswers = collect($data->custom_answers ?? [])
                ->map(static fn ($answer): string => trim((string) $answer))
                ->values()
                ->all();

            if (count($providedAnswers) !== count($configuredQuestions)) {
                throw ValidationException::withMessages([
                    'custom_answers' => [__('Answers are required for all configured booking questions.')],
                ]);
            }

            $customFieldMap = [];
            foreach ($configuredQuestions as $index => $question) {
                $answer = $providedAnswers[$index] ?? '';
                if ($answer === '') {
                    throw ValidationException::withMessages([
                        'custom_answers' => [__('Answers are required for all configured booking questions.')],
                    ]);
                }
                $customFieldMap[$question] = $answer;
            }

            $usedSeats = TripSeatOccupancy::forTrip((string) $trip->getKey());

            if ($usedSeats + $totalTickets > (int) $product->capacity) {
                throw ValidationException::withMessages([
                    'ticket_quantities' => [__('This trip does not have enough remaining capacity.')],
                ]);
            }

            $bookingId = (string) Str::ulid();
            $plainCancelToken = Str::random(64);
            $contactPhone = $data->contact_phone === null || trim($data->contact_phone) === ''
                ? null
                : trim($data->contact_phone);

            $booking = Booking::query()->create([
                'id' => $bookingId,
                'program_id' => $program->getKey(),
                'trip_id' => $trip->getKey(),
                'contact_name' => $data->contact_name,
                'contact_email' => $data->contact_email,
                'contact_phone' => $contactPhone,
                'contact_locale' => AppLocale::normalize($data->locale),
                'cancel_token_hash' => CancelPublicBookingAction::hashToken($plainCancelToken),
                'cancel_token' => $plainCancelToken,
                'customer_id' => $customer?->getKey(),
                'confirmation_expires_at' => $customer === null
                    ? now()->addMinutes((int) config('bookings.hold_minutes'))->min($trip->scheduled_departure_at)
                    : null,
            ]);

            foreach ($nonZeroQuantities as $ticketTypeId => $quantity) {
                for ($i = 0; $i < $quantity; $i++) {
                    BookingTicket::query()->create([
                        'id' => (string) Str::ulid(),
                        'booking_id' => $bookingId,
                        'ticket_type_id' => (string) $ticketTypeId,
                        'name' => $data->contact_name,
                        'email' => $data->contact_email,
                        'country' => strtoupper($data->country),
                        'custom_fields' => $customFieldMap,
                        'waiver_confirmation_id' => null,
                    ]);
                }
            }

            return $booking;
        });

        if ($booking->isConfirmed()) {
            SendBookingConfirmationNotificationAction::run($booking);
        } else {
            SendBookingEmailLinkAction::dispatch($booking);
        }

        return new PublicBookingCreatedData(
            id: (string) $booking->getKey(),
            trip_id: (string) $booking->trip_id,
            total_tickets: $booking->bookingTickets()->count(),
            contact_name: $data->contact_name,
            contact_email: $data->contact_email,
            confirmation_expires_at: $booking->confirmation_expires_at?->toIso8601String(),
        );
    }

    /**
     * Must run inside a transaction: the lock keeps two simultaneous bookings of the same guest, on
     * two different trips, from both passing the check.
     *
     * @throws ValidationException
     */
    private function assertCanBookAgain(string $email, ?string $locale): void
    {
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', ['booking-email|'.$email]);

        $maxActive = (int) config('bookings.max_active_per_customer');

        if (Booking::query()->activeForEmail($email)->count() >= $maxActive) {
            throw ValidationException::withMessages([
                'contact_email' => [__(
                    'This email address already has :max upcoming bookings, the maximum. Cancel one to book again.',
                    ['max' => $maxActive],
                    AppLocale::normalize($locale),
                )],
            ]);
        }
    }

    /**
     * @param  array<string, int>  $quantities
     * @param  Collection<string, TicketType>  $ticketTypes
     *
     * @throws ValidationException
     */
    private function assertTicketDependencyConstraints(array $quantities, Collection $ticketTypes): void
    {
        foreach ($ticketTypes as $ticketType) {
            $dependsOnTicketTypeId = $ticketType->depends_on_ticket_type_id;
            $maxPerReferenceTicket = $ticketType->max_per_reference_ticket;

            if ($dependsOnTicketTypeId === null || $maxPerReferenceTicket === null) {
                continue;
            }

            $dependentTicketTypeId = (string) $ticketType->getKey();
            $dependentQuantity = (int) ($quantities[$dependentTicketTypeId] ?? 0);

            if ($dependentQuantity <= 0) {
                continue;
            }

            $referenceTicketType = $ticketTypes->get((string) $dependsOnTicketTypeId)
                ?? TicketType::query()->whereKey($dependsOnTicketTypeId)->first();

            if ($referenceTicketType === null) {
                throw ValidationException::withMessages([
                    "ticket_quantities.{$dependentTicketTypeId}" => [__('Invalid ticket dependency configuration.')],
                ]);
            }

            $referenceQuantity = (int) ($quantities[(string) $dependsOnTicketTypeId] ?? 0);

            if ($referenceQuantity <= 0) {
                throw ValidationException::withMessages([
                    "ticket_quantities.{$dependentTicketTypeId}" => [__('Select at least one :reference ticket before adding :dependent tickets.', [
                        'reference' => $referenceTicketType->title,
                        'dependent' => $ticketType->title,
                    ])],
                ]);
            }

            $allowedDependentQuantity = $referenceQuantity * (int) $maxPerReferenceTicket;

            if ($dependentQuantity > $allowedDependentQuantity) {
                throw ValidationException::withMessages([
                    "ticket_quantities.{$dependentTicketTypeId}" => [__('You may select at most :max :dependent ticket(s) per :reference ticket.', [
                        'max' => $maxPerReferenceTicket,
                        'dependent' => $ticketType->title,
                        'reference' => $referenceTicketType->title,
                    ])],
                ]);
            }
        }
    }
}
