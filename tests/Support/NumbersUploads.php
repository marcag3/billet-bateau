<?php

namespace Tests\Support;

/**
 * Numbers the changes when they are made, like the queue of a device: sent again, a change keeps its number. The
 * devices of a test share one name, since none uses the number of another.
 */
trait NumbersUploads
{
    private const string CLIENT_ID = 'device';

    private int $lastOpId = 0;

    /**
     * @param  array<string, mixed>  $entry
     * @return array<string, mixed>
     */
    private function numbered(array $entry): array
    {
        return ['op_id' => ++$this->lastOpId, ...$entry];
    }
}
