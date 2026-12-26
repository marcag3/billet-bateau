<?php

namespace App\Actions;

use App\Models\Booking;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\Trip;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Uses a link sent to a customer's email address: verifies the address, creates the account if needed
 * and confirms the booking the link was sent for.
 */
final class UseCustomerLinkAction
{
    public function __construct(private readonly CancelPublicBookingAction $cancelAction) {}

    /**
     * Only reads: mail filters open links on their own.
     *
     * @return array{valid: bool, reason?: string, data?: array<string, mixed>}
     */
    public function preview(#[\SensitiveParameter] string $token): array
    {
        $link = CustomerLink::findByToken($token);
        $booking = $link?->booking;
        $refusal = $this->refusal($link, $booking);

        if ($link === null || $refusal !== null) {
            return ['valid' => false, 'reason' => $refusal ?? 'invalid'];
        }

        $booking?->load([
            'program:id,name,slug,is_active,end_date,line_1,line_2,city,postal_code,country,timezone',
            'trip:id,scheduled_departure_at,product_id',
            'trip.product:id,name,description,banner_object_key,boat_type_id',
            'trip.product.boatType:id,banner_object_key',
            'bookingTickets.ticketType:id,title',
        ]);

        return [
            'valid' => true,
            'data' => [
                'email' => $link->email,
                'booking' => $booking === null ? null : $this->cancelAction->toPreviewData($booking),
                'confirmation_expires_at' => $booking?->confirmation_expires_at?->toIso8601String(),
            ],
        ];
    }

    /**
     * @throws ValidationException
     */
    public function handle(#[\SensitiveParameter] string $token): Customer
    {
        return DB::transaction(function () use ($token): Customer {
            $link = CustomerLink::findByToken($token);
            $booking = $link?->booking;

            // Seats are counted under the lock of the trip. Without it, another guest could see this
            // booking as expired and take its seats while it is being confirmed.
            if ($booking !== null) {
                Trip::query()->whereKey($booking->trip_id)->lockForUpdate()->first();
                $booking = Booking::query()->whereKey($booking->getKey())->lockForUpdate()->first();
            }

            $link = $link === null ? null : CustomerLink::query()->whereKey($link->getKey())->lockForUpdate()->first();

            if ($link === null || $this->refusal($link, $booking) !== null) {
                $this->refuse();
            }

            if ($booking === null) {
                $link->update(['used_at' => now()]);

                return $this->account(Customer::whoMaySignIn($link->email) ?? $this->refuse());
            }

            CustomerLink::useAllOf($booking);

            $customer = $this->account(Customer::fromBooking($booking));
            $this->confirm($booking, $customer);

            return $customer;
        });
    }

    /**
     * The link proves the address. Another link of the same guest may have created the account meanwhile.
     */
    private function account(Customer $customer): Customer
    {
        return $customer->exists ? $customer : Customer::query()->firstOrCreate(['email' => $customer->email], [
            'name' => $customer->name,
            'locale' => $customer->locale,
            'email_verified_at' => now(),
        ]);
    }

    private function confirm(Booking $booking, Customer $customer): void
    {
        $wasConfirmed = $booking->isConfirmed();
        $booking->customer_id = $customer->getKey();

        if (! $wasConfirmed) {
            $booking->markConfirmed();
        }

        $booking->save();

        if (! $wasConfirmed) {
            SendBookingConfirmationNotificationAction::run($booking);
        }
    }

    /**
     * An expired booking is never confirmed, even if seats are left: the guest books again, and the
     * new booking goes through the capacity check.
     */
    private function refusal(?CustomerLink $link, ?Booking $booking): ?string
    {
        if ($link === null) {
            return 'invalid';
        }

        if ($link->booking_id === null) {
            return match (true) {
                $link->used_at !== null => 'used',
                $link->expires_at->isPast() => 'expired',
                // Since the link was sent, staff cancelled the only booking of the guest or corrected its address.
                Customer::whoMaySignIn($link->email) === null => 'invalid',
                default => null,
            };
        }

        // Staff may have cancelled the booking, or corrected the address the link was sent to.
        if ($booking === null || Customer::normalizeEmail($booking->contact_email) !== $link->email) {
            return 'invalid';
        }

        if ($link->used_at !== null || $link->expires_at->isPast()) {
            return match (true) {
                $booking->isConfirmed() => 'already_confirmed',
                $link->used_at !== null => 'used',
                default => 'booking_expired',
            };
        }

        return match (true) {
            $booking->isConfirmed() => null,
            $booking->isConfirmationExpired() => 'booking_expired',
            $booking->hasDeparted() => 'departed',
            default => null,
        };
    }

    private function refuse(): never
    {
        throw ValidationException::withMessages([
            'token' => [__('This link is no longer valid.')],
        ]);
    }
}
