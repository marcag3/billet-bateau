<?php

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Str;
use Laravel\Sanctum\HasApiTokens;

#[Fillable(['name', 'email', 'google_id', 'password'])]
#[Hidden(['password', 'remember_token', 'pending_email_token_hash'])]
class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, Notifiable;

    use HasUlids;

    /** What to fill to cancel the change of address that waits for its confirmation. */
    public const array NO_PENDING_EMAIL = [
        'pending_email' => null,
        'pending_email_token_hash' => null,
        'pending_email_expires_at' => null,
    ];

    protected $attributes = self::NO_PENDING_EMAIL;

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'pending_email_expires_at' => 'datetime',
        ];
    }

    /** @return Attribute<string, string> */
    protected function email(): Attribute
    {
        return Attribute::set(fn (string $value): string => self::normalizeEmail($value));
    }

    /** Emails are stored and compared in this form. */
    public static function normalizeEmail(?string $email): string
    {
        return Str::lower(trim((string) $email));
    }

    public static function hashEmailToken(#[\SensitiveParameter] string $token): string
    {
        return hash('sha256', $token);
    }

    /** The address that waits for its confirmation, while its link works. */
    public function currentPendingEmail(): ?string
    {
        return $this->pending_email_expires_at?->isFuture() === true ? $this->pending_email : null;
    }

    /**
     * What the app knows about the signed-in user.
     *
     * @return array{id: string, name: string, email: string, pending_email: string|null}
     */
    public function toSessionPayload(): array
    {
        return [
            'id' => (string) $this->getAuthIdentifier(),
            'name' => $this->name,
            'email' => $this->email,
            'pending_email' => $this->currentPendingEmail(),
        ];
    }

    public function voyages(): HasMany
    {
        return $this->hasMany(Voyage::class);
    }

    public function guides(): HasMany
    {
        return $this->hasMany(Guide::class);
    }

    /** @return BelongsToMany<Program, $this> */
    public function programs(): BelongsToMany
    {
        return $this->belongsToMany(Program::class)->withTimestamps();
    }
}
