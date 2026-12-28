<?php

namespace Tests\Support;

use Closure;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\Concurrency;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use LogicException;

/**
 * Runs the requests in separate PHP processes, each with its own database connection. The data has to
 * be committed for them to see it, hence the truncation instead of a transaction.
 */
trait RunsSimultaneousRequests
{
    use DatabaseTruncation;

    protected function tearDown(): void
    {
        $this->truncateTablesForAllConnections();

        parent::tearDown();
    }

    /**
     * Whether each task went through, rather than being refused by the validation.
     *
     * @param  list<Closure(): mixed>  $tasks
     * @return list<bool>
     */
    private function race(array $tasks): array
    {
        $database = DB::connection()->getDatabaseName();
        // The processes start at different speeds: they wait for each other.
        $startAt = microtime(true) + 1.5;

        $synchronized = [];
        foreach ($tasks as $task) {
            $synchronized[] = static function () use ($task, $database, $startAt): bool {
                if (DB::connection()->getDatabaseName() !== $database) {
                    throw new LogicException('Not on the test database.');
                }

                usleep((int) max(0, ($startAt - microtime(true)) * 1_000_000));

                try {
                    $task();

                    return true;
                } catch (ValidationException) {
                    return false;
                }
            };
        }

        return Concurrency::driver('process')->run($synchronized);
    }

    /**
     * Stops once after the first query like this one. Without a query, starts while the other is stopped.
     */
    private static function pausedAt(?string $query, Closure $task): Closure
    {
        return static function () use ($query, $task): void {
            if ($query === null) {
                usleep(500_000);
            }

            $isPaused = false;
            DB::listen(static function (QueryExecuted $executed) use ($query, &$isPaused): void {
                if ($query !== null && ! $isPaused && preg_match($query, $executed->sql) === 1) {
                    $isPaused = true;
                    usleep(1_000_000);
                }
            });

            $task();
        };
    }
}
