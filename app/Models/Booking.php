<?php

namespace App\Models;

use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Concerns\CountsPeople;
use Database\Factories\BookingFactory;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\Log;

class Booking extends Model
{
    use CountsPeople;

    /** @use HasFactory<BookingFactory> */
    use HasFactory;

    use HasUlids;
    use SoftDeletes;

    protected $fillable = [
        'id',
        'program_id',
        'trip_id',
        'contact_name',
        'contact_email',
        'contact_phone',
        'contact_locale',
        'cancel_token_hash',
        'cancel_token',
        'guest_token_hash',
        'early_reminder_sent_at',
        'morning_reminder_sent_at',
        'departure_informed_at',
        'attendance_confirmed_at',
        'confirmation_expires_at',
        'customer_id',
        'created_at',
        'updated_at',
    ];

    protected function casts(): array
    {
        return [
            'cancel_token' => 'encrypted',
            'early_reminder_sent_at' => 'datetime',
            'morning_reminder_sent_at' => 'datetime',
            'departure_informed_at' => 'datetime',
            'attendance_confirmed_at' => 'datetime',
            'cancelled_by' => BookingCancelledBy::class,
            'confirmation_expires_at' => 'datetime',
            'deleted_at' => 'datetime',
            'created_at' => 'datetime',
            'updated_at' => 'datetime',
        ];
    }

    /**
     * @return BelongsTo<Program, $this>
     */
    public function program(): BelongsTo
    {
        return $this->belongsTo(Program::class, 'program_id');
    }

    /**
     * @return BelongsTo<Trip, $this>
     */
    public function trip(): BelongsTo
    {
        return $this->belongsTo(Trip::class, 'trip_id');
    }

    /**
     * The departure this booking was cancelled with, null when it was not cancelled with its trip.
     *
     * @return BelongsTo<Voyage, $this>
     */
    public function cancelledByVoyage(): BelongsTo
    {
        return $this->belongsTo(Voyage::class, 'cancelled_by_voyage_id');
    }

    /**
     * Set once the guest confirmed the booking from their verified email address.
     *
     * @return BelongsTo<Customer, $this>
     */
    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class, 'customer_id');
    }

    public function passengers(): HasMany
    {
        return $this->hasMany(Passenger::class, 'booking_id');
    }

    /** @return HasMany<BookingTicket, $this> */
    public function bookingTickets(): HasMany
    {
        return $this->hasMany(BookingTicket::class, 'booking_id');
    }

    /**
     * A public booking waits for its guest to confirm their email address. Until then it holds its
     * seats, up to `confirmation_expires_at`; null means confirmed. Nothing is written on expiry, so
     * that a device offline stops counting the booking at the same moment as the server.
     */
    public function isConfirmed(): bool
    {
        return $this->confirmation_expires_at === null;
    }

    public function isConfirmationExpired(): bool
    {
        return $this->confirmation_expires_at !== null && $this->confirmation_expires_at->lte(now());
    }

    /**
     * Staff may leave before the scheduled time.
     */
    public function hasDeparted(): bool
    {
        return $this->trip()
            ->whereHas('voyages', static fn ($voyages) => $voyages
                ->whereIn('status', [VoyageStatus::Underway, VoyageStatus::Completed]))
            ->exists();
    }

    /**
     * Whether the guest still waits for the departure: once it is past, or once they boarded, an email about a
     * change by staff tells them nothing. The app of the staff applies the same rule to say who gets one
     * (`resources/js/utilities/guest-email-scope.ts`).
     */
    public function isAwaitingDeparture(): bool
    {
        return $this->trip()->where('scheduled_departure_at', '>', now())->exists()
            && ! $this->hasDeparted()
            && $this->passengers()->doesntExist();
    }

    /**
     * Cancelled because its trip was. Restoring the trip restores the booking, which stays complete until then.
     */
    public function isCancelledWithTrip(): bool
    {
        return $this->trashed() && $this->cancelled_by_voyage_id !== null;
    }

    /**
     * @param  Builder<Booking>  $query
     */
    public function scopeWithContactEmail(Builder $query): void
    {
        $query->whereRaw("trim(coalesce(contact_email, '')) <> ''");
    }

    /**
     * @param  Builder<Booking>  $query
     */
    public function scopeForEmail(Builder $query, string $email): void
    {
        $query->whereRaw('lower(contact_email) = ?', [Customer::normalizeEmail($email)]);
    }

    /**
     * The bookings that the owner of an address may see and change, past ones included. One of them is
     * enough to get an account.
     *
     * @param  Builder<Booking>  $query
     */
    public function scopeConfirmedForEmail(Builder $query, string $email): void
    {
        $query->forEmail($email)->whereNull('confirmation_expires_at');
    }

    /**
     * The bookings that the owner of an address can still confirm: the same rule as `PublicBookingStatus::Pending`.
     *
     * @param  Builder<Booking>  $query
     */
    public function scopeOnHoldForEmail(Builder $query, string $email): void
    {
        $query
            ->forEmail($email)
            ->where('confirmation_expires_at', '>', now())
            ->whereDoesntHave('trip.voyages', static function (Builder $query): void {
                $query->whereIn('status', [VoyageStatus::Underway, VoyageStatus::Completed]);
            });
    }

    /**
     * Confirmed, or still held for its guest.
     *
     * @param  Builder<Booking>  $query
     */
    public function scopeNotExpired(Builder $query): void
    {
        $query->where(static function (Builder $query): void {
            $query->whereNull('confirmation_expires_at')->orWhere('confirmation_expires_at', '>', now());
        });
    }

    /**
     * Upcoming bookings of a guest that hold seats, in any program.
     *
     * @param  Builder<Booking>  $query
     */
    public function scopeActiveForEmail(Builder $query, string $email): void
    {
        $query
            ->forEmail($email)
            ->notExpired()
            ->whereHas('trip', static function (Builder $query): void {
                $query->where('scheduled_departure_at', '>', now());
            });
    }

    /**
     * The device that booked online keeps the secret itself, in no email and no address.
     */
    public static function hashGuestToken(#[\SensitiveParameter] string $token): string
    {
        return hash('sha256', $token);
    }

    /**
     * The booking that this device made, cancelled or not.
     */
    public static function findByGuestToken(#[\SensitiveParameter] string $token): ?self
    {
        return self::withTrashed()->where('guest_token_hash', self::hashGuestToken($token))->first();
    }

    public static function hashCancelToken(#[\SensitiveParameter] string $token): string
    {
        return hash('sha256', $token);
    }

    /**
     * The booking of the links to cancel it and to answer a reminder, cancelled or not.
     */
    public static function findByCancelToken(#[\SensitiveParameter] string $token): ?self
    {
        if (preg_match('/^[A-Za-z0-9]{64}$/D', $token) !== 1) {
            return null;
        }

        return self::withTrashed()->where('cancel_token_hash', self::hashCancelToken($token))->first();
    }

    public function plainCancelToken(): ?string
    {
        $raw = $this->getAttributes()['cancel_token'] ?? null;

        if (! is_string($raw) || $raw === '') {
            return null;
        }

        try {
            return $this->fromEncryptedString($raw);
        } catch (DecryptException $exception) {
            Log::warning('Unable to decrypt booking cancel_token.', [
                'booking_id' => $this->getKey(),
                'exception' => $exception,
            ]);

            return null;
        }
    }
}
