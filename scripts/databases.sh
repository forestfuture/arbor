#!/usr/bin/env bash
# Starts compose.yml's database servers for a CI job in the background, so the job's setup runs while they pull and start, then waits for them when its tests need them (#806).
#
#   scripts/databases.sh start <service>...  starts them, and returns at once
#   scripts/databases.sh wait                waits until they answer, and fails if one doesn't
#   scripts/databases.sh logs                prints their logs, for a job that failed
set -euo pipefail

compose=(docker compose --file "$(dirname "$0")/../compose.yml")
state="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/arbor-databases"

case "${1:-}" in
  start)
    shift
    # With none named, compose would start them all, and four of them listen on 3306.
    if [ "$#" -eq 0 ]; then
      echo "Name the services to start, from compose.yml's:" >&2
      "${compose[@]}" config --services >&2
      exit 2
    fi
    mkdir -p "$state"
    rm -f "$state/status"
    # Detached from this step, which ends at once: the runner stops it when the job ends. The
    # status is written whole, then moved into place, so wait never reads half of it.
    nohup bash -c 'state=$1; shift; "$@" >"$state/log" 2>&1; echo $? >"$state/status.tmp"; mv "$state/status.tmp" "$state/status"' \
      start "$state" "${compose[@]}" up --detach --wait --wait-timeout 240 "$@" >/dev/null 2>&1 &
    ;;
  wait)
    # compose's --wait-timeout bounds a server that never answers, but not a pull that stalls
    # before it, so the wait has a deadline of its own: a stuck job would run for hours.
    deadline=$((SECONDS + 300))
    until [ -f "$state/status" ]; do
      if [ "$SECONDS" -ge "$deadline" ]; then
        cat "$state/log" 2>/dev/null || true
        echo "The databases didn't start within 5 minutes" >&2
        exit 1
      fi
      sleep 1
    done
    cat "$state/log"
    exit "$(cat "$state/status")"
    ;;
  logs)
    "${compose[@]}" logs --no-color --timestamps
    ;;
  *)
    echo "Usage: $0 start <service>... | wait | logs" >&2
    exit 2
    ;;
esac
