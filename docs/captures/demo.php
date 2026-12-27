<?php

/**
 * The data of the images of the README: LocalDemoSeeder on the next 15 July at 14:00, plus the regular departures
 * of the next week for the calendar. Prints that time. Run by take.sh, on an empty database.
 */

use App\Models\Product;
use App\Models\Program;
use App\Models\Trip;
use Carbon\CarbonImmutable;
use Database\Seeders\LocalDemoSeeder;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Date;

require __DIR__.'/../../vendor/autoload.php';
(require __DIR__.'/../../bootstrap/app.php')->make(Kernel::class)->bootstrap();

if (Program::query()->exists()) {
    throw new RuntimeException('This database has programs already: run docs/captures/take.sh instead.');
}

$now = CarbonImmutable::parse('July 15 14:00', 'America/Toronto');
$now = $now->isPast() ? $now->addYear() : $now;
Date::setTestNow($now);

app(LocalDemoSeeder::class)->run();

$program = Program::query()->where('slug', LocalDemoSeeder::PROGRAM_SLUG)->sole();
$program->update(['name' => 'Demo boat tours']);
$productIds = Product::query()->whereBelongsTo($program)->pluck('id', 'name');

for ($day = $now->startOfWeek(CarbonImmutable::SUNDAY)->addWeek(), $end = $day->addWeek(); $day < $end; $day = $day->addDay()) {
    $departures = [10 => 'Grand rabaska · Boucle', 13 => 'Rabaska · Boucle', 15 => 'Grand rabaska · Boucle'];

    foreach ($day->isWeekend() ? [...array_keys($departures), 17] : array_keys($departures) as $hour) {
        Trip::query()->create([
            'program_id' => $program->getKey(),
            'product_id' => $productIds[$departures[$hour] ?? 'Rabaska · Boucle'],
            'scheduled_departure_at' => $day->setTime($hour, 0)->utc(),
        ]);
    }
}

echo $now->toIso8601String();
