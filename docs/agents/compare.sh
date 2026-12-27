#!/usr/bin/env bash
# Plays the same probe on two versions of the code, and shows how their outputs differ. For a change that must change
# nothing for people.
#
#   docs/agents/compare.sh <base> <probe.php|probe.ts> [new]     run it on the host
#
# <new> is HEAD by default, and `.` is the working tree, uncommitted changes included. Exit code: 0 same, 1 different (a
# probe that fails on one side only is a difference), 2 nothing to compare. `compare.sh HEAD <probe>` must say « Same »:
# otherwise the probe prints something that changes at each run.
#
# The probe is a file of your scratchpad that prints text about what it did:
# - PHP: `echo`. It runs inside a test, in a transaction of a new database: `$this->postJson()`, `$this->travelTo()`,
#   factories and fakes work. Emails stay in memory, jobs run at once, disks are fake, HTTP requests are refused. The
#   rate limits are off: with a clock that stands still they never reset, and both versions would only answer 429.
# - TypeScript: `console.log`. Vitest runs it as `resources/js/tests/compare-probe.ts`, so it imports
#   `../utilities/trip-seats`. A top-level `await` works.
#
# The clock stands still at 2026-07-10 12:00 UTC, and ids, tokens and Faker follow a sequence. When a version creates one
# more record, the next ids move: print names rather than ids. For a class or a file that only one version has, test
# with `class_exists()` or a dynamic `import()`.
#
# Both versions run with the dependencies installed in the working tree: this misleads when one of them wants others. The
# script warns when a lock file differs.
set -euo pipefail

if [ $# -lt 2 ] || [ $# -gt 3 ]; then sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "${BASH_SOURCE[0]}"; exit 2; fi
probe=$(realpath -e "$2") || exit 2
case "$probe" in *.php) kind=php ;; *.ts) kind=ts ;; *) echo "The probe must be a .php or a .ts file."; exit 2 ;; esac

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
root=$PWD
declare -A versions=([old]=$1 [new]=${3:-HEAD}) labels=() runs=() statuses=()
for side in old new; do
    if [ "${versions[$side]}" = . ]; then
        labels[$side]="working tree"
    else
        versions[$side]=$(git rev-parse --verify "${versions[$side]}^{commit}") || exit 2
        labels[$side]=$(git log -1 --format='%h %s' "${versions[$side]}")
    fi
done

run="compare_$$"
work=$(mktemp -d)
has_databases=false

# In a session of its own, like the versions: Ctrl-C must not cut what the server would still finish.
on_postgres() {
    setsid -w docker compose exec -T pgsql psql -qU root -d postgres "$@" </dev/null
}

clean_up() {
    trap '' INT TERM HUP PIPE
    # Docker Compose stops with its container. Killed while it creates one, it would leave it behind.
    while [ -n "$(jobs -pr)" ]; do
        docker rm -f "${run}_old" "${run}_new" >/dev/null 2>&1 || true
        sleep 0.1
    done
    if [ ${#runs[@]} -gt 0 ]; then docker rm -f "${run}_old" "${run}_new" >/dev/null 2>&1 || true; fi
    if $has_databases; then
        for side in old new; do
            on_postgres -c 'SET client_min_messages = error' -c "DROP DATABASE IF EXISTS ${run}_$side WITH (FORCE)" || true
        done
    fi
    rm -rf "$work"
}
trap clean_up EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
trap 'exit 141' PIPE

copy_version() {
    local side=$1 copy=$2 file
    local version=${versions[$side]}
    mkdir "$copy"
    if [ "$version" = . ]; then
        # Without the files deleted from the tree, which git still lists.
        git ls-files -z --cached --others --exclude-standard |
            while IFS= read -r -d '' file; do if [ -e "$file" ] || [ -L "$file" ]; then printf '%s\0' "$file"; fi; done |
            tar -c --null -T - | tar -x -C "$copy"
    else
        git archive "$version" | tar -x -C "$copy"
    fi
    mkdir "$copy/vendor" "$copy/node_modules"
    cp .env "$copy/.env"
    for file in composer.lock package-lock.json; do
        cmp -s "$file" "$copy/$file" || echo "Warning: the $side version has another $file than the working tree, whose dependencies are used."
    done
}

write_php_runner() {
    local copy=$1 database=$2
    cp "$probe" "$copy/tests/compare-probe.php"
    sed "s/name=\"DB_DATABASE\" value=\"testing\"/name=\"DB_DATABASE\" value=\"$database\"/" "$copy/phpunit.xml" >"$copy/phpunit-compare.xml"
    grep -q "value=\"$database\"" "$copy/phpunit-compare.xml"
    cat >"$copy/tests/CompareProbeTest.php" <<'PHP'
<?php

namespace Tests;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Routing\Middleware\ThrottleRequestsWithRedis;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\Uid\Ulid;
use Symfony\Component\Uid\Uuid;
use Throwable;

// The class map comes from the working tree. Without it, Composer looks for our classes in this copy.
(function (): void {
    $this->classMap = array_filter(
        $this->classMap,
        static fn (string $class): bool => preg_match('/^(App|Database|Tests)\\\\/', $class) !== 1,
        ARRAY_FILTER_USE_KEY,
    );
})->call(require __DIR__.'/../vendor/autoload.php');

class CompareProbeTest extends TestCase
{
    use RefreshDatabase;

    public function test_probe(): void
    {
        $this->travelTo('2026-07-10 12:00:00');
        // Errors as people get them, without a trace full of line numbers.
        config(['app.debug' => false]);
        $this->withoutVite();
        $this->withoutMiddleware([ThrottleRequests::class, ThrottleRequestsWithRedis::class]);
        Http::preventStrayRequests();
        foreach (array_keys(config('filesystems.disks')) as $disk) {
            Storage::fake($disk);
        }
        mt_srand(1);
        $count = 0;
        Str::createUlidsUsing(static function () use (&$count): Ulid {
            return new Ulid(sprintf('%026d', ++$count));
        });
        Str::createUuidsUsing(static function () use (&$count): Uuid {
            return Uuid::fromString(sprintf('00000000-0000-4000-8000-%012x', ++$count));
        });
        Str::createRandomStringsUsing(static function (int $length) use (&$count): string {
            return substr(str_repeat(hash('sha256', (string) ++$count), intdiv($length, 64) + 1), 0, $length);
        });

        $output = __DIR__.'/../compare-output.txt';
        touch($output);
        // Written at once, so that a probe that dies leaves what it said.
        ob_start(static function (string $text) use ($output): string {
            file_put_contents($output, $text, FILE_APPEND);

            return '';
        }, 1);
        $level = ob_get_level();

        try {
            require __DIR__.'/compare-probe.php';
            $this->addToAssertionCount(1);
        } catch (Throwable $exception) {
            echo PHP_EOL.'FAILED '.$exception::class.': '.$exception->getMessage().PHP_EOL;

            throw $exception;
        } finally {
            while (ob_get_level() >= $level) {
                ob_end_flush();
            }
        }
    }
}
PHP
}

write_ts_runner() {
    local copy=$1
    cp "$probe" "$copy/resources/js/tests/compare-probe.ts"
    cat >"$copy/resources/js/tests/compare.test.ts" <<'TS'
import { appendFileSync } from 'node:fs';
import { formatWithOptions } from 'node:util';
import { it, vi } from 'vitest';

it('plays the probe', { timeout: 60_000 }, async () => {
    const print = (...values: unknown[]) =>
        appendFileSync('compare-output.txt', `${formatWithOptions({ depth: null, maxArrayLength: null, maxStringLength: null }, ...values)}\n`);
    appendFileSync('compare-output.txt', '');
    vi.spyOn(console, 'log').mockImplementation(print);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-10T12:00:00Z') });
    let count = 0;
    vi.spyOn(Math, 'random').mockImplementation(() => (++count * 0.618033988749895) % 1);
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++count).padStart(12, '0')}`);

    try {
        await import('./compare-probe');
    } catch (error) {
        print(`FAILED ${error}`);
        throw error;
    }
});
TS
}

start() {
    local side=$1 copy=$2 command
    if [ $kind = php ]; then
        command=(vendor/bin/phpunit --colors=never --configuration=phpunit-compare.xml tests/CompareProbeTest.php)
    else
        command=(node_modules/.bin/vitest run --no-color --configLoader=runner resources/js/tests/compare.test.ts)
    fi
    setsid -w docker compose run --rm --no-deps -T --name "${run}_$side" -e SHOW_WELCOME_MESSAGE=false \
        -v "$copy:/var/www/html" -v "$root/vendor:/var/www/html/vendor:ro" -v "$root/node_modules:/var/www/html/node_modules:ro" \
        laravel.test "${command[@]}" >"$work/$side.log" 2>&1 </dev/null &
    runs[$side]=$!
}

echo "Old: ${labels[old]}"
echo "New: ${labels[new]}"
for side in old new; do
    copy_version $side "$work/$side"
    if [ $kind = php ]; then
        write_php_runner "$work/$side" "${run}_$side"
        has_databases=true
        on_postgres -c "CREATE DATABASE ${run}_$side"
    else
        write_ts_runner "$work/$side"
    fi
    start $side "$work/$side"
done

for side in old new; do
    statuses[$side]=0
    wait "${runs[$side]}" || statuses[$side]=$?
    if [ -f "$work/$side/compare-output.txt" ]; then
        # The message of a database error names the database.
        sed "s/${run}_$side/compare/g" "$work/$side/compare-output.txt" >"$work/$side.txt"
    fi
done
runs=()

for side in old new; do
    if [ ! -f "$work/$side.txt" ]; then
        tail -n 60 "$work/$side.log"
        echo "FAILED: the probe did not start on the $side version."
        exit 2
    fi
    if [ "${statuses[$side]}" != 0 ]; then echo "The probe stopped with the exit code ${statuses[$side]}." >>"$work/$side.txt"; fi
done

if [ "${statuses[old]}" != 0 ] && [ "${statuses[new]}" != 0 ]; then
    tail -n 60 "$work/new.log"
    diff -u --label "old" --label "new" "$work/old.txt" "$work/new.txt" || true
    echo "FAILED: the probe stops on both versions."
    exit 2
fi
if [ ! -s "$work/old.txt" ] && [ ! -s "$work/new.txt" ]; then
    echo "FAILED: the probe printed nothing."
    exit 2
fi
if diff -u --label "old: ${labels[old]}" --label "new: ${labels[new]}" "$work/old.txt" "$work/new.txt"; then
    head -n 10 "$work/new.txt"
    echo "Same: $(wc -l <"$work/new.txt") lines, starting as above."
    exit 0
fi
for side in old new; do
    if [ "${statuses[$side]}" != 0 ]; then tail -n 40 "$work/$side.log"; echo "The probe stops on the $side version only."; fi
done
echo "DIFFERENT"
exit 1
