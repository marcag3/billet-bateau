<?php

namespace App\Console\Commands;

use App\Support\Media\BannerReferences;
use App\Support\ObjectStorage\ObjectStorage;
use Illuminate\Console\Command;

class PruneOrphanUploadsCommand extends Command
{
    protected $signature = 'media:prune-orphan-uploads {--hours=168 : Only delete uploads older than this many hours (offline devices may attach an upload days later)}';

    protected $description = 'Delete uploaded images that no program, product or boat type references.';

    public function handle(ObjectStorage $objectStorage, BannerReferences $bannerReferences): int
    {
        $disk = $objectStorage->disk();
        $cutoff = now()->subHours(max(1, (int) $this->option('hours')))->getTimestamp();
        $deleted = 0;

        foreach ($bannerReferences->unused($disk->files('uploads')) as $objectKey) {
            if ($disk->lastModified($objectKey) > $cutoff) {
                continue;
            }

            $disk->delete($objectKey);
            $deleted++;
        }

        $this->info('Deleted '.$deleted.' orphan upload(s).');

        return self::SUCCESS;
    }
}
