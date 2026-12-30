<?php

namespace App\Models;

use App\Enums\PublicBookingStatus;
use App\Support\AppLocale;
use Database\Factories\CustomerFactory;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Support\Str;

/**
 * A guest who confirmed their email address. Signs in with an emailed link, on the `customer` guard
 * only: not a staff {@see User}, and without API tokens, so Sanctum never accepts one.
 *
 * The database deletes the account for good, and signs the guest out, with their last booking (in any program and in any
 * state): see the migration `2026_12_29_235500`. They get one back by booking again.
 */
class Customer extends Authenticatable
{
    /** @use HasFactory<CustomerFactory> */
    use HasFactory;

    use HasUlids;

    protected $fillable = [
        'email',
        'name',
        'locale',
        'email_verified_at',
    ];

    /** There is no password and no "remember me" column. */
    protected $authPasswordName = '';

    protected $rememberTokenName = '';

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
        ];
    }

    /**
     * Every booking made with their verified address, on hold and expired ones included. Someone else may have typed
     * the address: until the customer confirms such a booking, they can only confirm or cancel it.
     *
     * @return Builder<Booking>
     */
    public function bookings(): Builder
    {
        return Booking::query()->forEmail($this->email);
    }

    /**
     * Those that still wait to be confirmed. See {@see PublicBookingStatus::Pending}.
     *
     * @return Builder<Booking>
     */
    public function bookingsOnHold(): Builder
    {
        return Booking::query()->onHoldForEmail($this->email);
    }

    /**
     * The bookings this customer may see and change: the confirmed ones made with their verified address,
     * whoever made them and whenever. `customer_id` gives no access: when staff correct the address of a
     * booking, it leaves the account of the previous guest and joins the account of the new one.
     *
     * @return Builder<Booking>
     */
    public function confirmedBookings(): Builder
    {
        return Booking::query()->confirmedForEmail($this->email);
    }

    /**
     * Who may sign in with an address: its account or, for a guest whom staff booked, a new one filled from
     * their latest booking. The new one is not saved: only a link opened by its owner creates an account.
     *
     * @param  bool  $isLocked  In a transaction, to save the account: whoever deletes the bookings waits, and then finds it.
     */
    public static function whoMaySignIn(string $email, bool $isLocked = false): ?self
    {
        $customer = self::query()->where('email', self::normalizeEmail($email))->when($isLocked, static fn (Builder $query): Builder => $query->sharedLock())->first();

        if ($customer !== null) {
            return $customer;
        }

        // All of them, in one order: with a limit, the deletion of the latest one while this waits would hide the others.
        $booking = Booking::query()->confirmedForEmail($email)->orderBy('id')
            ->when($isLocked, static fn (Builder $query): Builder => $query->sharedLock())
            ->get()
            ->sortByDesc('created_at')
            ->first();

        return $booking === null ? null : self::fromBooking($booking);
    }

    /**
     * The account as it still is, for a booking to join: it may have lost its last booking since the request began. It
     * then stays until the end of the transaction. Comes after the locks of the trips and of the booking.
     */
    public function stillThere(): ?self
    {
        return self::query()->whereKey($this->getKey())->sharedLock()->first();
    }

    /** Not saved. */
    public static function fromBooking(Booking $booking): self
    {
        $email = self::normalizeEmail($booking->contact_email);

        return new self([
            'email' => $email,
            'name' => $booking->contact_name ?? $email,
            'locale' => AppLocale::normalize($booking->contact_locale),
        ]);
    }

    /** Emails are stored and compared in this form. */
    public static function normalizeEmail(?string $email): string
    {
        return Str::lower(trim((string) $email));
    }
}
