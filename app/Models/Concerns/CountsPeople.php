<?php

namespace App\Models\Concerns;

use App\Models\Passenger;
use Illuminate\Database\Eloquent\Attributes\Scope;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * For a model with {@see Passenger} rows. Several rows with the same ticket are one person, whom several devices
 * offline boarded: `withCount('passengers')` would count them several times.
 *
 * @property-read int|null $people_count
 */
trait CountsPeople
{
    /**
     * @param  Builder<static>  $query
     */
    #[Scope]
    protected function withPeopleCount(Builder $query): void
    {
        $query->withAggregate(
            'passengers as people_count',
            DB::raw('distinct coalesce(passengers.booking_ticket_id, passengers.id)'),
            'count',
        );
    }
}
