<?php

namespace Database\Seeders;

use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Seed the application's database.
     */
    public function run(): void
    {
        $this->call([
            UserSeeder::class,
            ProgramSnapshotSeeder::class,
            BoatTypeSnapshotSeeder::class,
            BoatSnapshotSeeder::class,
            WaterRouteSnapshotSeeder::class,
            TemplateDaySnapshotSeeder::class,
            TicketTypeSnapshotSeeder::class,
            TripSnapshotSeeder::class,
            // After the trips, which seed the products.
            TemplateDaySlotSnapshotSeeder::class,
        ]);
    }
}
