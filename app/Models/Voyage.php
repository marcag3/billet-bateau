<?php

namespace App\Models;

use App\Enums\VoyageStatus;
use App\Models\Concerns\CountsPeople;
use Database\Factories\VoyageFactory;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * A deleted departure is only marked, as someone who boarded on it may still bring it back: `DeletedDepartures` decides. In
 * the database, the trigger `follow_deleted_voyage` takes its passengers off, and marks its boats and guides with it.
 */
class Voyage extends Model
{
    use CountsPeople;

    /** @use HasFactory<VoyageFactory> */
    use HasFactory;

    use HasUlids;
    use SoftDeletes;

    /** Also the limit of the field in `useCancellationDialogs.ts`. */
    public const int CANCELLATION_REASON_MAX_LENGTH = 150;

    protected $fillable = [
        'id',
        'program_id',
        'user_id',
        'trip_id',
        'water_route_id',
        'scheduled_departure_at',
        'started_at',
        'arrived_at',
        'status',
        'cancelled_from_status',
        'cancellation_reason',
        'creation_id',
        'created_at',
        'updated_at',
    ];

    protected function casts(): array
    {
        return [
            'scheduled_departure_at' => 'datetime',
            'started_at' => 'datetime',
            'arrived_at' => 'datetime',
            'status' => VoyageStatus::class,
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

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * @return BelongsTo<Trip, $this>
     */
    public function trip(): BelongsTo
    {
        return $this->belongsTo(Trip::class, 'trip_id');
    }

    public function waterRoute(): BelongsTo
    {
        return $this->belongsTo(WaterRoute::class, 'water_route_id');
    }

    public function boats(): BelongsToMany
    {
        return $this->belongsToMany(Boat::class, 'voyage_boat')->withTimestamps();
    }

    public function guides(): BelongsToMany
    {
        return $this->belongsToMany(Guide::class, 'voyage_guide')->withTimestamps();
    }

    public function passengers(): HasMany
    {
        return $this->hasMany(Passenger::class, 'voyage_id');
    }
}
