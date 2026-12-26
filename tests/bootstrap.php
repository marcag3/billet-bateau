<?php

require __DIR__.'/../vendor/autoload.php';

/**
 * One PHPUnit run at a time per test database: concurrent runs deadlock on its migrations. A second
 * run waits here. The system drops the lock when the process ends, so it never goes stale.
 */
(static function (): void {
    if (getenv('TESTING_DATABASE_LOCKED') !== false) {
        return;
    }

    $database = getenv('DB_DATABASE') ?: 'testing';
    $lock = fopen(sys_get_temp_dir()."/phpunit-{$database}.lock", 'c');

    if ($lock === false) {
        throw new RuntimeException("Cannot open the lock file of test database [{$database}].");
    }

    if (! flock($lock, LOCK_EX | LOCK_NB)) {
        fwrite(STDERR, "Another test run is using database [{$database}]. Waiting for it to finish...".PHP_EOL);
        flock($lock, LOCK_EX);
    }

    putenv('TESTING_DATABASE_LOCKED=1');
    register_shutdown_function(static fn (): bool => flock($lock, LOCK_UN));
})();
