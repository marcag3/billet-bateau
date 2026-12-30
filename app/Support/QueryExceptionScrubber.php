<?php

namespace App\Support;

use Exception;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;
use ReflectionProperty;

/**
 * Takes out of a failed query what PostgreSQL quotes: the whole row (« Failing row contains »), the key that exists
 * already, or the invalid value. They name guests, and the report goes to logs that nobody empties. `config/database.php`
 * already leaves the values of the query out.
 */
final class QueryExceptionScrubber
{
    /**
     * The same exception, for its type and its trace.
     */
    public static function scrub(QueryException $exception): QueryException
    {
        $quoted = $exception->getPrevious()?->getMessage() ?? '';
        // The row and the key are on the next lines, and an invalid value comes last, in quotes.
        $reason = Str::before(Str::before($quoted, "\n"), ': "');

        foreach ($quoted === '' ? [] : [$exception, $exception->getPrevious()] as $reported) {
            (new ReflectionProperty(Exception::class, 'message'))
                ->setValue($reported, str_replace($quoted, $reason, $reported->getMessage()));
        }

        return $exception;
    }
}
