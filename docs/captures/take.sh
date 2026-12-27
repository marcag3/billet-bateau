#!/usr/bin/env bash
# Takes the images of the README again, all of them, into docs/images.
#
#   docs/captures/take.sh [folder]     run it on the host, after `npm run build` if the frontend changed
#
# Starts a stack of its own, with an empty database, and deletes it at the end: the data of the working tree is
# neither shown nor touched. The clock says 15 July, 14:00, so the images are the same at any hour.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
output=${1:-$root/docs/images}
work=$(mktemp -d)

export APP_PORT=8180 FORWARD_POWERSYNC_PORT=8181 VITE_PORT=8182 FORWARD_DB_PORT=8183 FORWARD_REDIS_PORT=8184
export FORWARD_MAILPIT_PORT=8185 FORWARD_MAILPIT_DASHBOARD_PORT=8186 FORWARD_RUSTFS_PORT=8187 FORWARD_RUSTFS_CONSOLE_PORT=8188

stack() {
    docker compose --project-directory "$root" -p billet-bateau-captures "$@" </dev/null
}

clean_up() {
    stack down --volumes --rmi local >/dev/null 2>&1 || echo "The stack billet-bateau-captures is still there." >&2
    rm -rf "$work"
}
trap clean_up EXIT

stack up -d --wait laravel.test >"$work/stack.log" 2>&1 || { tail -n 20 "$work/stack.log"; exit 1; }
stack exec -T laravel.test php artisan migrate --force --no-interaction >"$work/stack.log" 2>&1 || { tail -n 20 "$work/stack.log"; exit 1; }
now=$(stack exec -T laravel.test php docs/captures/demo.php) || { echo "$now"; exit 1; }

cp "$root/docs/captures/captures.py" "$work"
"$root/docs/agents/browser.sh" "$work/captures.py" "$now" "$APP_PORT" "$FORWARD_POWERSYNC_PORT" || {
    if [ -f "$work/failure.png" ]; then cp "$work/failure.png" "${TMPDIR:-/tmp}/captures-failure.png"; echo "Copied to ${TMPDIR:-/tmp}/captures-failure.png"; fi
    exit 1
}

mkdir -p "$output"
cp "$work"/images/* "$output"
du -bc "$output"/* | sed "s|$output/||"
