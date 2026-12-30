#!/usr/bin/env bash
# Checks a commit as it will be pushed, whatever other sessions are changing in the working tree.
#
#   docs/agents/check-commit.sh [--again] [commit]     HEAD by default; run it on the host
#
# Runs `composer check` on a clean copy, and the PHP suite at the same time when the commits since
# origin/staging touch more than the frontend and the docs. The suite runs in parts, each with its own database
# and storage, so they never meet each other nor the tests of another session. After the suite, compares the committed Wayfinder files with
# generated ones, like the CI: they hold line numbers of the controllers. Dependencies are the ones installed in the working tree.
#
# A success is remembered for a day: the same files, with the same dependencies, settings, images and script, are not
# checked twice, whichever session asks. `--again` checks them all the same.
#
# The whole output of each run stays for a week in the folder that its first lines name.
#
# It lasts 1 to 4 minutes: start it in the background. Cut short, it stops its containers and drops its databases; killed
# outright, the next run does it.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
root=$PWD
is_again=false
if [ "${1:-}" = "--again" ]; then is_again=true; shift; fi
commit=$(git rev-parse --verify "${1:-HEAD}^{commit}")
copy=$(mktemp -d)
storages=$(mktemp -d) # Outside the copy, where Pint would check them.
database="testing_commit_$$"
parts=4

label="billet-bateau.check-commit"

on_postgres() {
    docker compose exec -T pgsql psql -qU root -d postgres "$@" </dev/null
}

# Only one check runs at a time, so all that carries the label or the name of its databases belongs to this one or to a
# run that was killed. Cutting the script does not stop its containers, which would slow the next check down.
stop_leftovers() {
    docker ps -aq --filter "label=$label" | xargs -r docker rm -f >/dev/null || true
    on_postgres -Atc "SELECT datname FROM pg_database WHERE datname LIKE 'testing\_commit\_%'" 2>/dev/null |
        while read -r leftover; do on_postgres -c "DROP DATABASE IF EXISTS \"$leftover\" WITH (FORCE)" || true; done
}

has_lock=false
clean_up() {
    trap '' INT TERM HUP
    if $has_lock; then stop_leftovers; fi
    rm -rf "$copy" "$storages"
}
trap clean_up EXIT
trap 'echo "Cut short: nothing was proved"; exit 130' INT TERM HUP

# One at a time: two at once slow each other down until the slowest tests time out. What runs in the background
# does not inherit the lock (9>&-): it would outlive a script that is killed.
exec 9>"$(git rev-parse --git-common-dir)/check-commit.lock"
flock -n 9 || { echo "Waiting for the check of another session"; flock 9; }
has_lock=true
stop_leftovers

# After a commit that a hook refused, the last commit is the one before.
uncommitted=$(git status --porcelain)
if [ -n "$uncommitted" ]; then
    echo "Not checked, because it is not committed:"
    head -n 20 <<<"$uncommitted"
fi

needs_suite=yes
if [ "$(git diff --name-only "origin/staging...$commit" | grep -cvE '^(resources/js/|docs/|\.ai/|\.claude/|\.githooks/|[^/]+\.md$|(eslint\.config\.js|knip\.jsonc|tsconfig\.json)$)')" = 0 ]; then needs_suite=no; fi

# Everything that the result depends on. A file that is missing counts as such.
images=$(docker compose config --images | sort | xargs docker image inspect --format '{{.Id}}')
successes="$(git rev-parse --git-common-dir)/check-commit.successes"
key=$({
    git rev-parse "$commit^{tree}"
    echo "$images"
    for file in .env vendor/composer/installed.json node_modules/.package-lock.json public/build/manifest.json "${BASH_SOURCE[0]}"; do
        sha256sum "$file" 2>/dev/null || echo "no $file"
    done
} | sha256sum | cut -d ' ' -f 1)

# A run with the PHP suite covers one that does not need it.
if ! $is_again && [ -f "$successes" ]; then
    known=$(awk -v key="$key" -v suite="$needs_suite" -v oldest="$(($(date +%s) - 86400))" \
        '$1 == key && $2 >= oldest && (suite == "no" || $3 == "yes") { line = $0 } END { print line }' "$successes")
    if [ -n "$known" ]; then
        read -r _ at suite_ran <<<"$known"
        echo "Already checked: $(git log -1 --format='%h %s' "$commit")"
        echo "Same files, dependencies and settings, on $(date -d "@$at" '+%F %H:%M'). PHP suite: $suite_ran."
        echo "OK"
        exit 0
    fi
fi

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
    docker compose run --rm --no-deps -T --label "$label=$$" \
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
        php artisan test --compact --no-ansi --configuration="phpunit-$part.xml" >"$logs/php-$part.log" 2>&1 9>&- &
    suite+=($!)
}

logs="$(git rev-parse --path-format=absolute --git-common-dir)/check-commit.logs"
mkdir -p "$logs"
find "$logs" -mindepth 1 -maxdepth 1 -mtime +7 -exec rm -r {} +
logs="$logs/$(date +%Y%m%d-%H%M%S)-$(git rev-parse --short "$commit")"
mkdir "$logs"

echo "Checking $(git log -1 --format='%h %s' "$commit")"
echo "The whole output goes to $logs"
in_copy composer check >"$logs/check.log" 2>&1 9>&- &
check=$!

suite=()
if [ $needs_suite = yes ]; then
    for part in $(seq $parts); do
        on_postgres -c "CREATE DATABASE ${database}_$part"
        start_part "$part"
    done
fi

status=0
if wait "$check"; then grep '│' "$logs/check.log"; else status=1; tail -n 80 "$logs/check.log"; fi
if [ ${#suite[@]} = 0 ]; then
    echo "PHP suite: not needed, only the frontend or the docs changed."
else
    for part in $(seq $parts); do
        if wait "${suite[part - 1]}"; then
            grep -E '^ *(Tests|Duration):' "$logs/php-$part.log"
        else
            status=1
            tail -n 80 "$logs/php-$part.log"
        fi
    done

    # Wayfinder reads column types from the database, which the suite has just migrated.
    mkdir "$copy/wayfinder"
    cp -r "$copy/resources/js/actions" "$copy/resources/js/routes" "$copy/wayfinder"
    in_copy env APP_ENV=local DB_DATABASE="${database}_1" php artisan wayfinder:generate >"$logs/wayfinder.log" 2>&1 ||
        { status=1; tail -n 40 "$logs/wayfinder.log"; }
    for directory in actions routes; do
        if ! diff -r "$copy/wayfinder/$directory" "$copy/resources/js/$directory" >"$logs/wayfinder-$directory.diff"; then
            status=1
            head -n 20 "$logs/wayfinder-$directory.diff"
            echo "resources/js/$directory is out of date: run php artisan wayfinder:generate and commit the result."
        fi
    done
fi

if [ $status = 0 ]; then
    echo "$key $(date +%s) $needs_suite" >>"$successes"
    echo "OK"
else
    # The tables at the end can push the names of the failed tests out of the lines above.
    sed 's/\x1b\[[0-9;]*m//g' "$logs"/*.log | grep -E '^(\[vitest\])? *(FAIL|FAILED|⨯) ' | sort -u | head -n 20 || true
    echo "The whole output is in $logs"
    echo "FAILED"
fi
exit $status
