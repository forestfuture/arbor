#!/usr/bin/env bash
# What hetzner.ts runs on the server it creates, as root on Ubuntu, from the home folder:
#
#   hetzner.sh setup                    installs everything, from repo.bundle, and starts Postgres
#   hetzner.sh compare <run> <rounds>   compares the ORMs, and writes results/run-<run>.json
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive CI=true
export VP_HOME="$HOME/.vite-plus" VP_NODE_MANAGER=yes
export PATH="$VP_HOME/bin:$PATH"

# Postgres gets one half of the CPUs and the benchmarks the other, so neither waits for the other's.
# They're sorted by core, since two CPUs that share a core slow each other down.
mapfile -t cpus < <(lscpu --parse=CPU,CORE | grep -v '^#' | sort -t, -k2,2n -k1,1n | cut -d, -f1)
half=$((${#cpus[@]} / 2))
list() {
  local IFS=,
  echo "$*"
}

case "${1:-}" in
  setup)
    # The image finishes setting itself up after SSH answers, and exits 2 for a mere warning.
    cloud-init status --wait >/dev/null || true
    # Updates in the background would take the benchmarks' CPU time.
    systemctl stop unattended-upgrades apt-daily{,-upgrade}.{timer,service} || true
    # The update doesn't wait for apt's lock, as the install does.
    for attempt in {1..30}; do
      apt-get -qq update && break
      [ "$attempt" -lt 30 ] || exit 1
      sleep 5
    done
    apt-get -qq -o DPkg::Lock::Timeout=300 install docker.io docker-compose-v2 git unzip >/dev/null
    git clone --quiet repo.bundle arbor
    cd arbor
    VP_VERSION="$(sed -n 's/^  vite-plus: //p' pnpm-workspace.yaml)"
    export VP_VERSION
    curl -fsSL https://vite.plus | bash
    vp install --frozen-lockfile
    vp run bench:install
    docker compose up --detach --wait postgres-bench
    docker update --cpuset-cpus "$(list "${cpus[@]:0:half}")" "$(docker compose ps --quiet postgres-bench)"
    ;;
  compare)
    cd arbor
    # Straight to the container: the port compose.yml opens goes through a process of Docker's, which
    # would run on the benchmarks' half.
    address="$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(docker compose ps --quiet postgres-bench)")"
    BENCHMARK_DATABASE_URL="postgres://postgres:postgres@$address:5432/postgres" taskset --cpu-list "$(list "${cpus[@]:half}")" \
      node tools/benchmarks/compare.ts --file "$HOME/results/run-$2.json" --rounds "$3"
    ;;
  *)
    echo "Usage: $0 setup | compare <run> <rounds>" >&2
    exit 2
    ;;
esac
