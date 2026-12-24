<?php

namespace App\PowerSync;

/**
 * What staff should know about the upload entry being applied, although it is accepted.
 *
 * Bound with scoped(), so that nothing is left for the next request of the same process. Work warnings
 * out from the current state, not from what the entry changes: a replayed entry then gives them again.
 */
final class UploadWarnings
{
    /** @var array<string, true> */
    private array $messages = [];

    /**
     * @param  string  $message  Worded with `__()`: staff read it.
     */
    public function add(string $message): void
    {
        $this->messages[$message] = true;
    }

    public function isEmpty(): bool
    {
        return $this->messages === [];
    }

    /**
     * @return list<string>
     */
    public function pull(): array
    {
        $messages = array_keys($this->messages);
        $this->messages = [];

        return $messages;
    }
}
