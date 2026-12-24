<?php

namespace App\Actions;

use App\Models\Customer;
use App\Models\CustomerLink;
use App\Notifications\CustomerLoginLinkNotification;
use App\Support\AppLocale;
use Illuminate\Support\Facades\Notification;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Emails a sign-in link to an existing customer. Dispatched as a job for every request, so that the
 * response says nothing, not even by its timing, about whether the account exists.
 */
final class SendCustomerLoginLinkAction
{
    use AsAction;

    /** @var list<int> */
    public array $jobBackoff = [30, 120];

    public function handle(string $email, ?string $locale = null): void
    {
        $customer = Customer::query()->where('email', Customer::normalizeEmail($email))->first();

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
