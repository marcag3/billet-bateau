<?php

namespace App\Console\Commands;

use App\Models\Trip;
use App\Models\Voyage;
use Illuminate\Console\Command;

class ListDuplicateVoyagesCommand extends Command
{
    protected $signature = 'voyages:duplicates';

    protected $description = 'List the trips that have several departures. Changes nothing.';

    public function handle(): int
    {
        $rows = Trip::query()
            ->has('voyages', '>', 1)
            ->with([
                'program:id,name',
                'voyages' => static fn ($voyages) => $voyages->withCount('passengers')->orderBy('id'),
            ])
            ->orderBy('scheduled_departure_at')
            ->get()
            ->flatMap(static fn (Trip $trip): array => $trip->voyages
                ->map(static fn (Voyage $voyage): array => [
                    $trip->program?->name,
                    $trip->scheduled_departure_at->toIso8601String(),
                    $trip->getKey(),
                    $voyage->getKey(),
                    $voyage->status->value,
                    $voyage->passengers_count,
                ])
                ->all());

        if ($rows->isEmpty()) {
            $this->info('Every trip has at most one departure.');

            return self::SUCCESS;
        }

        $this->table(['Program', 'Scheduled for', 'Trip', 'Departure', 'Status', 'Passengers'], $rows->all());

        return self::SUCCESS;
    }
}
