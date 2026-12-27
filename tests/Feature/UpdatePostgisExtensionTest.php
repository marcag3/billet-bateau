<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class UpdatePostgisExtensionTest extends TestCase
{
    use RefreshDatabase;

    public function test_migrate_updates_an_extension_older_than_the_image_even_with_nothing_to_migrate(): void
    {
        $current = $this->installedVersion();
        DB::table('pg_extension')->where('extname', 'postgis')->update(['extversion' => '3.6.0']);

        $this->artisan('migrate')->expectsOutputToContain('Nothing to migrate')->assertSuccessful();

        $this->assertNotSame('3.6.0', $current);
        $this->assertSame($current, $this->installedVersion());
    }

    private function installedVersion(): string
    {
        return DB::table('pg_extension')->where('extname', 'postgis')->value('extversion');
    }
}
