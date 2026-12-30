#!/usr/bin/env bash
# Runs a browser scenario written with app_browser.py, in a throwaway container.
#
#   docs/agents/browser.sh <scenario.py> [arguments]     run it on the host
#   CPUS=0.5 docs/agents/browser.sh <scenario.py>        as slow as a phone, workers included
#   BUILD=HEAD docs/agents/browser.sh <scenario.py>      on the frontend of this commit
#
# The app serves the last build: run `npm run build` first if the frontend changed. Give each scenario a
# folder of its own: the container can write there, and only read the repo.
#
# With BUILD, a second server gives the scenario the frontend of the commit, with the PHP and the database of the working
# tree. `public/build` stays as it is for everyone else. `app.network.deploy()` then goes to the build of the working tree.
set -euo pipefail

version=1.57.0
image="billet-bateau-browser:$version-pillow-psycopg"
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
scenario=$(realpath "$1")
shift

docker image inspect "$image" >/dev/null 2>&1 || docker build -q -t "$image" - >/dev/null <<DOCKERFILE
FROM mcr.microsoft.com/playwright/python:v$version-noble
RUN pip install -q --break-system-packages playwright==$version pillow==12.0.0 'psycopg[binary]==3.2.13'
DOCKERFILE

# The sign-ins of earlier runs, for `sign_in()`. A container does not see those of another stack: they go by port.
sessions="$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)/browser-sessions"
mkdir -p -m 700 "$sessions"

work=(-v "$(dirname "$scenario"):/work")
case "$scenario" in "$root"/*) work=() ; target="/repo/${scenario#"$root"/}" ;; *) target="/work/$(basename "$scenario")" ;; esac

# Single-use links of guests, made before the start for a scenario that opens some. The database is the one of the working tree.
links=
if grep -qs 'open_public_link(' "$(dirname "$scenario")"/*.py; then
    links=$(cd "$root" && docker compose exec -T laravel.test php docs/agents/public-links.php </dev/null) || { echo "$links"; exit 1; }
fi

name="billet-bateau-browser-$$"
clean_up() {
    trap '' INT TERM HUP PIPE
    docker rm -f "$name" "$name-server" >/dev/null 2>&1 || true
    rm -rf "${copy:-}"
}

# The frontend of a commit, built once outside the working tree, and kept for a week.
build_port=
if [ -n "${BUILD:-}" ]; then
    trap clean_up EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM HUP PIPE
    commit=$(git -C "$root" rev-parse --verify "$BUILD^{commit}")
    builds="$(dirname "$sessions")/browser-builds"
    mkdir -p "$builds"
    find "$builds" -mindepth 1 -maxdepth 1 -mtime +7 -exec rm -rf {} +
    cd "$root"
    if [ ! -d "$builds/$commit" ]; then
        copy=$(mktemp -d)
        git archive "$commit" | tar -x -C "$copy"
        mkdir "$copy/vendor" "$copy/node_modules"
        cp .env "$copy/.env"
        docker compose run --rm --no-deps -T --name "$name" -e VITE_SENTRY_RELEASE="$commit" -e VITE_SENTRY_DSN= -e SENTRY_UPLOAD=false \
            -v "$copy:/var/www/html" -v "$root/vendor:/var/www/html/vendor" -v "$root/node_modules:/var/www/html/node_modules" \
            laravel.test npm run build </dev/null >"$copy/build.log" 2>&1 || { tail -n 30 "$copy/build.log"; exit 1; }
        mv -T "$copy/public/build" "$builds/$commit" 2>/dev/null || [ -d "$builds/$commit" ]  # another run may have made it
    fi
    docker compose run -d --rm --no-deps --name "$name-server" -p 127.0.0.1::8080 -v "$builds/$commit:/var/www/html/public/build:ro" \
        laravel.test </dev/null >/dev/null 2>&1
    build_port=$(docker port "$name-server" 8080 | sed 's/.*://')
    curl -s -o /dev/null --retry 60 --retry-delay 1 --retry-all-errors "http://127.0.0.1:$build_port/up"
    echo "Frontend of $(git log -1 --format='%h %s' "$commit")"
fi

# A crash of the page would write its memory on the disk of the host, gigabytes each time. 1 stops it. 0 does
# not: the kernel ignores the limit when a program such as `systemd-coredump` receives the dump, except for 1 (core(5)).
run=(docker run --rm --init --name "$name" ${CPUS:+--cpus "$CPUS"} --ulimit core=1:1 --network host --user "$(id -u):$(id -g)"
    -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONUNBUFFERED=1 -e PUBLIC_LINKS -e BUILD_PORT -e PYTHONPATH=/repo/docs/agents
    -v "$root:/repo:ro" -v "$sessions:/sessions" "${work[@]}" "$image" python3 "$target" "$@")
export PUBLIC_LINKS=$links BUILD_PORT=$build_port
[ -n "$build_port" ] || exec "${run[@]}"
# In the background, so that a signal runs clean_up at once.
"${run[@]}" &
wait $!
