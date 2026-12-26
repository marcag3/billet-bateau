#!/usr/bin/env bash
# Checks a commit as it will be pushed, whatever other sessions are changing in the working tree.
#
#   docs/agents/check-commit.sh [commit]     HEAD by default; run it on the host
#
# Runs `composer check` on a clean copy, and the PHP suite at the same time when the commits since
# origin/staging touch more than the frontend and the docs. The suite runs in parts, each with its own database
# and storage, so they never meet each other nor the tests of another session. After the suite, compares the committed Wayfinder files with
# generated ones, like the CI: they hold line numbers of the controllers. Dependencies are the ones installed in the working tree.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
root=$PWD
commit=$(git rev-parse --verify "${1:-HEAD}^{commit}")
copy=$(mktemp -d)
storages=$(mktemp -d) # Outside the copy, where Pint would check them.
database="testing_commit_$$"
parts=4
has_databases=false

on_postgres() {
    docker compose exec -T pgsql psql -qU root -d postgres "$@" </dev/null
}

clean_up() {
    if $has_databases; then
        for part in $(seq $parts); do
            on_postgres -c "DROP DATABASE IF EXISTS ${database}_$part WITH (FORCE)" || true
        done
    fi
    rm -rf "$copy" "$storages"
}
trap clean_up EXIT

# One at a time: two at once slow each other down until the slowest tests time out.
exec 9>"$(git rev-parse --git-common-dir)/check-commit.lock"
flock -n 9 || { echo "Waiting for the check of another session"; flock 9; }

git archive "$commit" | tar -x -C "$copy"
mkdir "$copy/vendor" "$copy/node_modules"
cp .env "$copy/.env"
# Not in git: the PHPStan cache saves about a minute, and some tests read the Vite manifest.
for path in storage/phpstan public/build; do
    if [ -d "$path" ]; then cp -r "$path" "$copy/$path"; fi
done

# in_copy [docker options --] command
in_copy() {
    local options=()
    if [[ " $* " == *" -- "* ]]; then
        while [ "$1" != "--" ]; do options+=("$1"); shift; done
        shift
    fi
    docker compose run --rm --no-deps -T \
        -v "$copy:/var/www/html" -v "$root/vendor:/var/www/html/vendor" -v "$root/node_modules:/var/www/html/node_modules" \
        "${options[@]}" laravel.test "$@" </dev/null
}

# Shares the test files out, the biggest first, so that the parts last about as long.
start_part() {
    local part=$1 file
    {
        sed '/<testsuites>/,$d' "$copy/phpunit.xml"
        echo '<testsuites><testsuite name="part">'
        (cd "$copy" && find tests/Unit tests/Feature -name '*Test.php' -printf '%s %p\n') | sort -rn |
            awk -v part="$part" -v parts=$parts '{ n = (NR - 1) % (2 * parts); if (n >= parts) n = 2 * parts - 1 - n; if (n == part - 1) print "<file>" $2 "</file>" }'
        echo '</testsuite></testsuites>'
        sed '1,/<\/testsuites>/d' "$copy/phpunit.xml" | sed "s/name=\"DB_DATABASE\" value=\"testing\"/name=\"DB_DATABASE\" value=\"${database}_$part\"/"
    } >"$copy/phpunit-$part.xml"
    grep -q "value=\"${database}_$part\"" "$copy/phpunit-$part.xml"
    mkdir "$storages/$part"
    tar -c -C "$copy/storage" --exclude=./phpstan . | tar -x -C "$storages/$part"
    in_copy -v "$storages/$part:/var/www/html/storage" -- \
        php artisan test --compact --no-ansi --configuration="phpunit-$part.xml" >"$copy/php-$part.log" 2>&1 &
    suite+=($!)
}

echo "Checking $(git log -1 --format='%h %s' "$commit")"
in_copy composer check >"$copy/check.log" 2>&1 &
check=$!

suite=()
if git diff --name-only "origin/staging...$commit" | grep -qvE '^(resources/js/|docs/|\.ai/|\.claude/|[^/]+\.md$)'; then
    has_databases=true
    for part in $(seq $parts); do
        on_postgres -c "CREATE DATABASE ${database}_$part"
        start_part "$part"
    done
fi

status=0
if wait "$check"; then grep '│' "$copy/check.log"; else status=1; tail -n 80 "$copy/check.log"; fi
if [ ${#suite[@]} = 0 ]; then
    echo "PHP suite: not needed, only the frontend or the docs changed."
else
    for part in $(seq $parts); do
        if wait "${suite[part - 1]}"; then
            grep -E '^ *(Tests|Duration):' "$copy/php-$part.log"
        else
            status=1
            tail -n 80 "$copy/php-$part.log"
        fi
    done

    # Wayfinder reads column types from the database, which the suite has just migrated.
    mkdir "$copy/wayfinder"
    cp -r "$copy/resources/js/actions" "$copy/resources/js/routes" "$copy/wayfinder"
    in_copy env APP_ENV=local DB_DATABASE="${database}_1" php artisan wayfinder:generate >"$copy/wayfinder.log" 2>&1 ||
        { status=1; tail -n 40 "$copy/wayfinder.log"; }
    for directory in actions routes; do
        if ! diff -r "$copy/wayfinder/$directory" "$copy/resources/js/$directory" >"$copy/wayfinder.diff"; then
            status=1
            head -n 20 "$copy/wayfinder.diff"
            echo "resources/js/$directory is out of date: run php artisan wayfinder:generate and commit the result."
        fi
    done
fi

[ $status = 0 ] && echo "OK" || echo "FAILED"
exit $status
