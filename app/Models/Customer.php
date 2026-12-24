<?php

namespace App\Models;

use Database\Factories\CustomerFactory;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Support\Str;

/**
 * A guest who confirmed their email address. Signs in with an emailed link, on the `customer` guard
 * only: not a staff {@see User}, and without API tokens, so Sanctum never accepts one.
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

    /** @return HasMany<Booking, $this> */
    public function bookings(): HasMany
    {
        return $this->hasMany(Booking::class, 'customer_id');
    }

    /** Emails are stored and compared in this form. */
    public static function normalizeEmail(?string $email): string
    {
        return Str::lower(trim((string) $email));
    }
}
