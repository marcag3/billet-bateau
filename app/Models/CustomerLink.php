<?php

namespace App\Models;

use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\MassPrunable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

/**
 * A single-use link sent to an email address. It signs the customer in and, with a booking, confirms it.
 * Only the hash of the token is stored.
 */
class CustomerLink extends Model
{
    use HasUlids;
    use MassPrunable;

    protected $fillable = [
        'email',
        'booking_id',
        'token_hash',
        'expires_at',
        'used_at',
    ];

    protected function casts(): array
    {
        return [
            'expires_at' => 'datetime',
            'used_at' => 'datetime',
        ];
    }

    /**
     * Link to email: the token is after the `#`, which browsers never send, so it stays out of access logs.
     */
    public static function issueUrl(string $email, CarbonInterface $expiresAt, ?Booking $booking = null): string
    {
        $token = Str::random(64);

        self::query()->create([
            'email' => Customer::normalizeEmail($email),
            'booking_id' => $booking?->getKey(),
            'token_hash' => self::hashToken($token),
            'expires_at' => $expiresAt,
        ]);

        return url('/customer/link').'#'.$token;
    }

    public static function findByToken(#[\SensitiveParameter] string $token): ?self
    {
        return self::query()->where('token_hash', self::hashToken($token))->first();
    }

    /**
     * The guest may have asked for the email more than once: opened later, the other links say that the
     * booking is confirmed.
     */
    public static function useAllOf(Booking $booking): void
    {
        self::query()->where('booking_id', $booking->getKey())->whereNull('used_at')->update(['used_at' => now()]);
    }

    /** @return BelongsTo<Booking, $this> */
    public function booking(): BelongsTo
    {
        return $this->belongsTo(Booking::class, 'booking_id');
    }

    /**
     * Old links are kept a few days, to tell their holder why they no longer work.
     *
     * @return Builder<static>
     */
    public function prunable(): Builder
    {
        return static::query()->where('expires_at', '<', now()->subDays(7));
    }

    private static function hashToken(#[\SensitiveParameter] string $token): string
    {
        return hash('sha256', $token);
    }
}
