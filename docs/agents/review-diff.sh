#!/usr/bin/env bash
# Shows a diff to review in numbered pages, each short enough to reach an agent whole.
#
#   docs/agents/review-diff.sh [page] [range]     page 1 of origin/staging..HEAD by default
#
# Leaves out the generated code. The tests come last, after the code they cover.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
page=${1:-1}
range=${2:-origin/staging..HEAD}
generated=(':!resources/js/actions' ':!resources/js/routes' ':!resources/js/wayfinder' ':!package-lock.json' ':!composer.lock')
tests=(tests resources/js/tests)

{
    git diff --stat "$range"
    git diff "$range" -- . "${generated[@]}" "${tests[@]/#/:!}"
    git diff "$range" -- "${tests[@]}"
} | LC_ALL=C.UTF-8 awk -v page="$page" -v size=24000 '
    BEGIN { current = 1 }
    {
        if (used > 0 && used + length($0) + 1 > size) { current++; used = 0 }
        used += length($0) + 1
        if (current == page) print
    }
    END {
        if (page > current) { print "There are only " current " pages."; exit 1 }
        print "=== page " page " of " current (page < current ? ": go on with page " page + 1 : ": the end") " ==="
    }'
