<?php

namespace App\Support\Telescope;

use App\Support\SecretScrubber;
use Illuminate\Support\Collection;
use Laravel\Telescope\EntryUpdate;
use Laravel\Telescope\IncomingEntry;
use Laravel\Telescope\Storage\DatabaseEntriesRepository;

/**
 * Everything that Telescope records passes here. Its own `hideRequestParameters()` misses the nested fields, the
 * addresses, the response cookies and the messages of the exceptions.
 */
final class ScrubbedEntriesRepository extends DatabaseEntriesRepository
{
    /**
     * @param  Collection<int, IncomingEntry>  $entries
     */
    public function store(Collection $entries): void
    {
        foreach ($entries as $entry) {
            $entry->content = SecretScrubber::scrub($entry->content);
        }

        parent::store($entries);
    }

    /**
     * @param  Collection<int, EntryUpdate>  $updates
     * @return Collection<int, EntryUpdate>
     */
    public function update(Collection $updates): Collection
    {
        foreach ($updates as $update) {
            $update->changes = SecretScrubber::scrub($update->changes);
        }

        return parent::update($updates);
    }
}
