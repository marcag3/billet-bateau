<?php

namespace App\Models;

use App\Enums\ProgramRole;
use App\Models\Concerns\ResolvesMediaUrl;
use App\Support\ObjectStorage\EtagNormalizer;
use App\Support\ProgramTimezone;
use Database\Factories\ProgramFactory;
use Illuminate\Database\Eloquent\Attributes\Scope;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Str;

class Program extends Model
{
    /** @use HasFactory<ProgramFactory> */
    use HasFactory;

    use HasUlids;
    use ResolvesMediaUrl;

    /** Also the limit of the form, in `programs.validation.ts`. */
    public const int DESCRIPTION_MAX_LENGTH = 1000;

    protected $fillable = [
        'id',
        'name',
        'description',
        'theme_color',
        'is_active',
        'slug',
        'booking_questions',
        'email_signature',
        'line_1',
        'line_2',
        'city',
        'postal_code',
        'country',
        'timezone',
        'banner_object_key',
        'banner_mime_type',
        'banner_size_bytes',
        'banner_etag',
        'banner_uploaded_at',
        'start_date',
        'end_date',
        'created_at',
        'updated_at',
    ];

    protected function casts(): array
    {
        return [
            'is_active' => 'boolean',
            'banner_uploaded_at' => 'datetime',
            'start_date' => 'date',
            'end_date' => 'date',
            'booking_questions' => 'array',
            'created_at' => 'datetime',
            'updated_at' => 'datetime',
        ];
    }

    /**
     * @return Attribute<string|null, string|null>
     */
    protected function bannerEtag(): Attribute
    {
        return Attribute::make(
            get: fn (?string $value): ?string => $value,
            set: fn (?string $value): ?string => EtagNormalizer::normalize($value),
        );
    }

    #[Scope]
    protected function active(Builder $query): void
    {
        $query->where('is_active', true);
    }

    /**
     * Whether guests see it in the list, open its public page and book: until midnight on its last day, in its timezone.
     *
     * Only here, and not in SQL: PostgreSQL has its own list of timezones, and refuses the whole query for one that it
     * does not know.
     */
    public function isPublished(): bool
    {
        return $this->is_active && $this->end_date->toDateString() >= ProgramTimezone::today($this);
    }

    /** @return BelongsToMany<User, $this, ProgramUser> */
    public function users(): BelongsToMany
    {
        return $this->belongsToMany(User::class)
            ->using(ProgramUser::class)
            ->withPivot('role')
            ->withTimestamps();
    }

    public function userCanManage(string $userId): bool
    {
        return $this->users()->whereKey($userId)->exists();
    }

    public function userRole(string $userId): ?ProgramRole
    {
        $pivot = $this->users()->whereKey($userId)->first();

        if ($pivot === null || ! isset($pivot->pivot->role)) {
            return null;
        }

        return ProgramRole::tryFrom((string) $pivot->pivot->role);
    }

    public function userIsOwner(string $userId): bool
    {
        return $this->userRole($userId) === ProgramRole::Owner;
    }

    public function boats(): HasMany
    {
        return $this->hasMany(Boat::class, 'program_id');
    }

    /** @return HasMany<Trip, $this> */
    public function trips(): HasMany
    {
        return $this->hasMany(Trip::class, 'program_id');
    }

    /**
     * @return HasMany<Product, $this>
     */
    public function products(): HasMany
    {
        return $this->hasMany(Product::class, 'program_id');
    }

    public function waterRoutes(): HasMany
    {
        return $this->hasMany(WaterRoute::class, 'program_id');
    }

    public function bookings(): HasMany
    {
        return $this->hasMany(Booking::class, 'program_id');
    }

    /**
     * @return HasMany<ProgramInvitation, $this>
     */
    public function invitations(): HasMany
    {
        return $this->hasMany(ProgramInvitation::class, 'program_id');
    }

    /** @return HasMany<TicketType, $this> */
    public function ticketTypes(): HasMany
    {
        return $this->hasMany(TicketType::class, 'program_id');
    }

    /**
     * Public program routes resolve by slug and exclude the programs that are not published.
     *
     * @param  mixed  $value
     * @param  string|null  $field
     */
    public function resolveRouteBinding($value, $field = null): ?static
    {
        $field ??= $this->getRouteKeyName();

        $program = static::query()->where($field, $value)->first();

        return $program?->isPublished() === true ? $program : null;
    }

    /**
     * @return Attribute<string, string|int|float|null|bool>
     */
    protected function slug(): Attribute
    {
        return Attribute::make(
            set: static fn (mixed $value) => Str::lower(trim((string) $value)),
        );
    }
}
