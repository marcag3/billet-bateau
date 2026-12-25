<?php

namespace Tests\Feature;

use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Telescope\EntryType;
use Tests\TestCase;

class TelescopePruneTest extends TestCase
{
    use RefreshDatabase;

    /** Telescope is disabled in the tests: turning it off must not keep the old entries forever. */
    public function test_deletes_every_day_the_entries_older_than_a_week(): void
    {
        $this->freezeSecond();
        foreach ([EntryType::REQUEST, EntryType::EXCEPTION] as $type) {
            $this->entry("old {$type}", $type, daysAgo: 8);
            $this->entry("recent {$type}", $type, daysAgo: 6);
        }

        $prune = $this->scheduledPrune();
        Artisan::call(Str::after((string) $prune->command, "'artisan' "));

        $this->assertSame('0 4 * * *', $prune->expression);
        $this->assertEqualsCanonicalizing(
            ['recent request', 'recent exception'],
            DB::table('telescope_entries')->pluck('content')->all(),
        );
    }

    private function scheduledPrune(): Event
    {
        Artisan::all(); // The schedule is filled when the console starts.

        return (new Collection($this->app->make(Schedule::class)->events()))
            ->sole(fn (Event $event): bool => str_contains((string) $event->command, 'telescope:prune'));
    }

    private function entry(string $content, string $type, int $daysAgo): void
    {
        DB::table('telescope_entries')->insert([
            'uuid' => (string) Str::uuid(),
            'batch_id' => (string) Str::uuid(),
            'type' => $type,
            'content' => $content,
            'created_at' => now()->subDays($daysAgo),
        ]);
    }
}
