<?php

namespace App\Models;

use Database\Factories\CheckInFactory;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class CheckIn extends Model
{
    /** @use HasFactory<CheckInFactory> */
    use HasFactory;

    use HasUlids;

    protected $fillable = [
        'id',
        'booking_id',
        'voyage_id',
        'notes',
        'created_at',
        'updated_at',
    ];

    protected function casts(): array
    {
        return [
            'created_at' => 'datetime',
            'updated_at' => 'datetime',
        ];
    }

    public function booking(): BelongsTo
    {
        return $this->belongsTo(Booking::class, 'booking_id');
    }

    public function voyage(): BelongsTo
    {
        return $this->belongsTo(Voyage::class, 'voyage_id');
    }

    public function passengers(): HasMany
    {
        return $this->hasMany(Passenger::class, 'check_in_id');
    }

    /**
     * Whether someone is still on it, with the check-in itself or only with its booking. The app of the staff applies
     * the same rule before it deletes one (`writeRemoval()` in `resources/js/composables/useManifest.ts`).
     */
    public function isInUse(): bool
    {
        return Passenger::query()
            ->where('check_in_id', $this->getKey())
            ->orWhere('booking_id', $this->booking_id)
            ->exists();
    }
}
