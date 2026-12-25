<?php

namespace App\Actions;

use App\Models\Customer;
use App\Models\CustomerLink;
use App\Notifications\CustomerLoginLinkNotification;
use App\Support\AppLocale;
use Illuminate\Support\Facades\Notification;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Emails a sign-in link to a customer, or to a guest whom staff booked. Dispatched as a job for every request,
 * so that the response says nothing, not even by its timing, about whether the address has an account or a booking.
 */
final class SendCustomerLoginLinkAction
{
    use AsAction;

    /** @var list<int> */
    public array $jobBackoff = [30, 120];

    public function handle(string $email, ?string $locale = null): void
    {
        $customer = Customer::whoMaySignIn($email);

        if ($customer === null) {
            return;
        }

        $minutes = (int) config('bookings.login_link_minutes');

        Notification::route('mail', $customer->email)
            ->notify(
                (new CustomerLoginLinkNotification(
                    $customer,
                    CustomerLink::issueUrl($customer->email, now()->addMinutes($minutes)),
                    $minutes,
                ))->locale(AppLocale::normalize($locale ?? $customer->locale)),
            );
    }
}
