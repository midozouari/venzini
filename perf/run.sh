#!/usr/bin/env bash
# One k6 scenario on Venzini in Docker, held to 4 processors: perf/run.sh smoke|load|stress|spike|soak|limits|slow
# or `pages`: TC-PERF-01 to 03 in a browser (e2e/perf); more words go to Playwright: pages -g TC-PERF-01.
# The stack is a throwaway one with the fake settings of e2e/stack/test.env; its data is removed at the end.
# Results: perf/results/<scenario>/. Only the smoke test runs on a laptop; the others run on GitHub (perf.yml).
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
scenario=${1:?which scenario}
out=perf/results/$scenario
settings=e2e/stack/test.env
k6=grafana/k6:2.3.0@sha256:2dd4756ec6e14e62778916e1eb850108e4b499304c02df56760fa0bdb0fba0b8
setting() { sed -n "s/^$1=//p" "$settings" | tr -d '\r'; }
compose() {
  docker compose -p venzini-perf --env-file "$settings" -f docker-compose.yml -f docker-compose.perf.yml "$@"
}
sql() { compose exec -T db psql -U venzini_owner -d venzini -At -F, "$@"; }
sizes() {
  sql -c "SELECT relname, n_live_tup, pg_total_relation_size(relid) FROM pg_stat_user_tables ORDER BY 1"
}

rm -rf "$out" && mkdir -p "$out" && chmod 777 "$out"
sampler=
finish() {
  code=$?
  [ -z "$sampler" ] || kill "$sampler" 2>/dev/null || true
  compose logs --no-color --timestamps api db web > "$out/stack.log" 2>&1 || true
  compose down --volumes > /dev/null 2>&1 || true
  exit "$code"
}
trap finish EXIT

compose down --volumes > /dev/null 2>&1 || true
compose up -d --build --wait --wait-timeout 300 web

{
  echo "date: $(date -u +%FT%TZ)"
  echo "commit: $(git rev-parse HEAD)"
  echo "processor: $(sed -n 's/^model name.*: //p' /proc/cpuinfo | head -1), $(nproc) cores"
  echo "memory: $(free -m | awk '/^Mem/ {print $2}') MB"
  echo "limits: api 2 processors 512 MB, db 1.5 processors 512 MB, web 0.5 processors 128 MB"
} > "$out/machine.txt" 2>/dev/null || true

# 100 accounts in this throwaway database only: even ones managers, odd ones dispatchers, with the fake password.
sql -q -c "INSERT INTO app_user (full_name, login, password_hash, role)
  SELECT 'Speed test ' || i, 'perf.' || lpad(i::text, 3, '0'), u.password_hash, u.role
    FROM generate_series(1, 100) i
    JOIN app_user u ON u.login = CASE WHEN i % 2 = 1 THEN 'sara.m' ELSE 'karim.b' END"
sizes > "$out/tables-before.csv"

# Every 5 s: processor and memory of each container, and the connections of the API to the database.
(
  while true; do
    now=$(date +%s)
    docker stats --no-stream --format "$now,{{.Name}},{{.CPUPerc}},{{.MemUsage}}" \
      $(compose ps -q api db web) >> "$out/containers.csv" 2>/dev/null || true
    sql -c "SELECT $now, count(*), count(*) FILTER (WHERE state <> 'idle'),
      count(*) FILTER (WHERE wait_event_type = 'Lock') FROM pg_stat_activity
      WHERE usename = 'venzini_app'" >> "$out/connections.csv" 2>/dev/null || true
    sleep 3
  done
) &
sampler=$!

if [ "$scenario" = slow ]; then docker update --cpus "${SLOW_CPUS:-0.05}" "$(compose ps -q api)"; fi

if [ "$scenario" = pages ]; then
  sizes > "$out/tables-after.csv"
  PERF_RESULTS="$PWD/$out" pnpm --filter @venzini/e2e e2e:perf "${@:2}" 2>&1 | tee "$out/pages.log"
  exit
fi

code=0
# The password goes through the environment, never on the command line.
DEMO_PASSWORD=$(setting DEMO_PASSWORD) docker run --rm --network host --user "$(id -u):$(id -g)" \
  -e DEMO_PASSWORD -e SCENARIO="$scenario" -e BASE_URL="https://localhost:$(setting WEB_HTTPS_PORT)" \
  -v "$(pwd -W 2>/dev/null || pwd)/perf:/perf" "$k6" run --quiet --no-color --system-tags name,status,scenario \
  --out "csv=/$out/requests.csv.gz" --summary-export "/$out/summary.json" /perf/venzini.js \
  2>&1 | tee "$out/k6.log" || code=$?

sql -q -c 'ANALYZE' && sizes > "$out/tables-after.csv"
docker inspect --format '{{.Name}},{{.RestartCount}},{{.State.OOMKilled}},{{.State.Status}}' \
  $(compose ps -aq api db web) > "$out/restarts.csv"
compose logs --no-color api | { grep -E '"level":"?(error|fatal|50|60)' || true; } > "$out/api-errors.log"
node perf/report.mjs "$out"
# 99: a threshold of k6 stopped the run.
exit "$code"
