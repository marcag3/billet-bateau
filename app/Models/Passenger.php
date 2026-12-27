<?php

namespace App\Models;

use App\Models\Concerns\CountsPeople;
use Database\Factories\PassengerFactory;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One boarding. Two devices offline may each board the same guest, so a ticket may have several rows, which are one
 * person: to count people, use {@see CountsPeople}.
 */
class Passenger extends Model
{
    /** @use HasFactory<PassengerFactory> */
    use HasFactory;

    use HasUlids;

    protected $fillable = [
        'id',
        'voyage_id',
        'name',
        'booking_id',
        'booking_ticket_id',
        'check_in_id',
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

    public function voyage(): BelongsTo
    {
        return $this->belongsTo(Voyage::class, 'voyage_id');
    }

    public function booking(): BelongsTo
    {
        return $this->belongsTo(Booking::class, 'booking_id');
    }

    /** @return BelongsTo<BookingTicket, $this> */
    public function bookingTicket(): BelongsTo
    {
        return $this->belongsTo(BookingTicket::class, 'booking_ticket_id');
    }

    public function checkIn(): BelongsTo
    {
        return $this->belongsTo(CheckIn::class, 'check_in_id');
    }
}
