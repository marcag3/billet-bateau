#!/usr/bin/env bash
# `gh`, for a connection that loses packets: tries again after a network error, without posting twice.
#
#   docs/agents/gh.sh issue create --title "…" --body-file body.md
#   GH_TRY_SECONDS=600 docs/agents/gh.sh run watch 123     a command that lasts; 25 seconds per try by default
#
# Before it repeats `issue create` or `issue comment`, it looks for what the lost try may have posted. A refusal of
# GitHub (not found, not allowed, wrong argument) is final: it is shown at once, with the exit code of `gh`.
set -uo pipefail

tries=5
seconds=${GH_TRY_SECONDS:-25}
network_errors='error connecting|dial tcp|i/o timeout|timeout|timed out|connection (reset|refused)|unexpected EOF|: EOF|no such host|network is unreachable|HTTP 50[0234]|broken pipe'

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
started=$(date -u -d '2 minutes ago' +%Y-%m-%dT%H:%M:%SZ)

# A body read from the standard input must serve every try.
arguments=("$@")
title='' body='' positional=()
for ((i = 0; i < ${#arguments[@]}; i++)); do
    argument=${arguments[i]}
    case "$argument" in
        --title=* | --body=* | --body-file=*) value=${argument#*=} name=${argument%%=*} ;;
        --title | -t | --body | -b | --body-file | -F | --label | -l | --repo | -R | --assignee | -a) name=$argument; i=$((i + 1)); value=${arguments[i]:-} ;;
        -*) continue ;;
        *) positional+=("$argument"); continue ;;
    esac
    case "$name" in
        --title | -t) title=$value ;;
        --body | -b) body=$value ;;
        --body-file | -F)
            if [ "${positional[*]:0:1}" = api ]; then continue; fi
            if [ "$value" = - ]; then
                cat >"$work/body"
                value=$work/body
                if [[ "$argument" == --body-file=* ]]; then arguments[i]=--body-file=$value; else arguments[i]=$value; fi
            fi
            body=$(cat "$value") || exit 1
            ;;
    esac
done
action="${positional[*]:0:2}"

# Prints the address of what an earlier try posted. Returns 2 when GitHub cannot say.
posted() {
    local found
    case "$action" in
        "issue create")
            found=$(TITLE=$title STARTED=$started timeout "$seconds" gh issue list --state all --limit 20 --json title,url,createdAt \
                --jq '[.[] | select(.title == env.TITLE and .createdAt >= env.STARTED)][0].url // ""') || return 2
            ;;
        "issue comment")
            found=$(BODY=$body STARTED=$started timeout "$seconds" gh issue view "${positional[2]}" --json comments \
                --jq '[.comments[] | select((.body | gsub("\r"; "") | sub("\n+$"; "")) == env.BODY and .createdAt >= env.STARTED)][0].url // ""') || return 2
            ;;
        *) return 1 ;;
    esac
    [ -n "$found" ] && echo "$found"
}

for ((try = 1; try <= tries; try++)); do
    if [ $try -gt 1 ]; then
        sleep $((try - 1))
        posted
        case $? in
            0) exit 0 ;;
            2) echo "gh.sh: GitHub does not answer (try $try of $tries)" >&2; continue ;;
        esac
    fi
    timeout "$seconds" gh "${arguments[@]}" >"$work/out" 2>"$work/err"
    status=$?
    if [ $status = 0 ]; then
        cat "$work/out"
        cat "$work/err" >&2
        exit 0
    fi
    if [ $status != 124 ] && ! grep -qiE "$network_errors" "$work/err"; then
        cat "$work/out"
        cat "$work/err" >&2
        exit $status
    fi
    echo "gh.sh: no answer from GitHub (try $try of $tries)" >&2
done

cat "$work/err" >&2
echo "gh.sh: gave up. The last try may have been posted: look before you send it again." >&2
exit 1
