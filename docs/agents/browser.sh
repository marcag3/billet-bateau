#!/usr/bin/env bash
# Runs a browser scenario written with app_browser.py, in a throwaway container.
#
#   docs/agents/browser.sh <scenario.py> [arguments]     run it on the host
#
# The app serves the last build: run `npm run build` first if the frontend changed. Give each scenario a
# folder of its own: the container can write there, and only read the repo.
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

# A crash of the page would write its memory on the disk of the host, gigabytes each time. 1 stops it. 0 does
# not: the kernel ignores the limit when a program such as `systemd-coredump` receives the dump, except for 1 (core(5)).
PUBLIC_LINKS=$links exec docker run --rm --init --ulimit core=1:1 --network host --user "$(id -u):$(id -g)" -e HOME=/tmp -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONUNBUFFERED=1 -e PUBLIC_LINKS \
    -e PYTHONPATH=/repo/docs/agents -v "$root:/repo:ro" -v "$sessions:/sessions" "${work[@]}" "$image" python3 "$target" "$@"
