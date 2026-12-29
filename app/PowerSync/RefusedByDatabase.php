<?php

namespace App\PowerSync;

use Illuminate\Database\QueryException;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * What to report of a change that the database refuses. The original exception holds the values of the query, and
 * PostgreSQL adds the whole row: both name guests. The journal has the change.
 */
final class RefusedByDatabase extends RuntimeException
{
    public static function because(QueryException $exception): self
    {
        // An invalid value comes last in the reason, in quotes. The row is on the next line.
        $reason = Str::before(Str::before($exception->getPrevious()?->getMessage() ?? '', ': "'), "\n");
        $caller = array_find(
            $exception->getTrace(),
            static fn (array $call): bool => str_starts_with($call['file'] ?? '', app_path()),
        );

        return new self(sprintf(
            '%s (SQL: %s), at %s:%d',
            $reason,
            $exception->getSql(),
            $caller['file'] ?? 'unknown',
            $caller['line'] ?? 0,
        ));
    }
}
