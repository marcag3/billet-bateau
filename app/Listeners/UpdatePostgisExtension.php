<?php

namespace App\Listeners;

use Illuminate\Database\Events\MigrationsEnded;
use Illuminate\Database\Events\NoPendingMigrations;
use Illuminate\Support\Facades\DB;

/**
 * A newer PostGIS image leaves the extension of an existing database at its old version. Every
 * `php artisan migrate` brings it up to date, even with nothing to migrate, so every production start does.
 */
final class UpdatePostgisExtension
{
    public function handle(MigrationsEnded|NoPendingMigrations $event): void
    {
        // The old version still works with the new image: a failure must not stop the app from starting.
        rescue(static function (): void {
            $isOutdated = DB::table('pg_extension')
                ->join('pg_available_extensions', 'pg_available_extensions.name', '=', 'pg_extension.extname')
                ->where('extname', 'postgis')
                ->whereColumn('extversion', '<>', 'default_version')
                ->exists();

            if ($isOutdated) {
                DB::select('SELECT postgis_extensions_upgrade()');
            }
        });
    }
}
