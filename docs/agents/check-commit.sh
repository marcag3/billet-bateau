#!/usr/bin/env bash
# Checks a commit as it will be pushed, whatever other sessions are changing in the working tree.
#
#   docs/agents/check-commit.sh [commit]     HEAD by default; run it on the host
#
# Runs `composer check` on a clean copy, and the PHP suite at the same time when the commits since
# origin/staging touch more than the frontend and the docs. The suite gets a database of its own, so it
# never meets the tests of another session. Dependencies are the ones installed in the working tree.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
root=$PWD
commit=$(git rev-parse --verify "${1:-HEAD}^{commit}")
copy=$(mktemp -d)
database="testing_commit_$$"
has_database=false

clean_up() {
    if $has_database; then
        docker compose exec -T pgsql psql -qU root -d postgres -c "DROP DATABASE IF EXISTS $database WITH (FORCE)" || true
    fi
    rm -rf "$copy"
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

in_copy() {
    docker compose run --rm --no-deps -T \
        -v "$copy:/var/www/html" -v "$root/vendor:/var/www/html/vendor" -v "$root/node_modules:/var/www/html/node_modules" \
        laravel.test "$@" </dev/null
}

echo "Checking $(git log -1 --format='%h %s' "$commit")"
in_copy composer check >"$copy/check.log" 2>&1 &
check=$!

suite=
if git diff --name-only "origin/staging...$commit" | grep -qvE '^(resources/js/|docs/|\.ai/|\.claude/|[^/]+\.md$)'; then
    docker compose exec -T pgsql psql -qU root -d postgres -c "CREATE DATABASE $database"
    has_database=true
    sed -i "s/name=\"DB_DATABASE\" value=\"testing\"/name=\"DB_DATABASE\" value=\"$database\"/" "$copy/phpunit.xml"
    grep -q "value=\"$database\"" "$copy/phpunit.xml"
    in_copy php artisan test --compact --no-ansi >"$copy/php.log" 2>&1 &
    suite=$!
fi

status=0
if wait "$check"; then grep '│' "$copy/check.log"; else status=1; tail -n 80 "$copy/check.log"; fi
if [ -z "$suite" ]; then
    echo "PHP suite: not needed, only the frontend or the docs changed."
elif wait "$suite"; then
    tail -n 3 "$copy/php.log"
else
    status=1
    tail -n 80 "$copy/php.log"
fi

[ $status = 0 ] && echo "OK" || echo "FAILED"
exit $status
