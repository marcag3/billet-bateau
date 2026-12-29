<?php

namespace App\Console\Commands;

use App\PowerSync\UploadJournal;
use Illuminate\Console\Command;

class PruneUploadJournalCommand extends Command
{
    protected $signature = 'powersync:prune-journal {--days=90 : Only empty what was received more than this many days ago}';

    protected $description = 'Empty the refused changes whose program nobody knows: no deletion of a program will.';

    public function handle(): int
    {
        $emptied = UploadJournal::emptyThoseWithoutAProgram(now()->subDays(max(1, (int) $this->option('days'))));

        $this->info("Emptied {$emptied} change(s).");

        return self::SUCCESS;
    }
}
