<?php

namespace App\Models;

use Database\Factories\BookingTicketFactory;
use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class BookingTicket extends Model
{
    /** @use HasFactory<BookingTicketFactory> */
    use HasFactory;

    use HasUlids;

    protected $fillable = [
        'id',
        'booking_id',
        'ticket_type_id',
        'name',
        'email',
        'country',
        'custom_fields',
        'waiver_confirmation_id',
        'released_at',
        'created_at',
        'updated_at',
    ];

    /**
     * Every ticket keeps the price of its type on the day it was booked, whoever creates it. Only another type
     * changes it. `is_pay_what_you_can` is null for the tickets made before prices were recorded.
     */
    protected static function booted(): void
    {
        static::saving(static function (self $ticket): void {
            if (! $ticket->isDirty('ticket_type_id')) {
                return;
            }

            $ticketType = TicketType::query()->find($ticket->ticket_type_id, ['id', 'price_cents', 'is_pay_what_you_can']);
            $ticket->price_cents = $ticketType?->price_cents;
            $ticket->is_pay_what_you_can = $ticketType?->is_pay_what_you_can;
        });
    }

    protected function casts(): array
    {
        return [
            'price_cents' => 'integer',
            'is_pay_what_you_can' => 'boolean',
            'custom_fields' => 'array',
            'released_at' => 'datetime',
            'created_at' => 'datetime',
            'updated_at' => 'datetime',
        ];
    }

    public function booking(): BelongsTo
    {
        return $this->belongsTo(Booking::class, 'booking_id');
    }

    /** @return BelongsTo<TicketType, $this> */
    public function ticketType(): BelongsTo
    {
        return $this->belongsTo(TicketType::class, 'ticket_type_id');
    }

    /**
     * Several when several devices offline boarded the same guest: they are one person.
     *
     * @return HasMany<Passenger, $this>
     */
    public function passengers(): HasMany
    {
        return $this->hasMany(Passenger::class, 'booking_ticket_id');
    }
}
