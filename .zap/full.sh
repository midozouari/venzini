#!/usr/bin/env bash
# The full ZAP scan (P8-T6, docs/phase-8-plan.md section 5): .zap/full.sh <role> <part>
#   role: nobody, manager, dispatcher or admin; part: pages, or a part of the API below.
# It attacks only its own throwaway copy of Venzini, through nginx on HTTPS. The rate limits stay as they are: one
# request every 600 ms, under the 120 a minute of a user, and a machine and an account of its own for each part.
# Results: zap/<role>-<part>/. Findings and false alarms: docs/security-report.md.
set -euo pipefail
cd "$(dirname "$0")/.."
role=${1:?role} part=${2:?part}
out=$PWD/zap/$role-$part
settings=e2e/stack/test.env
zap=ghcr.io/zaproxy/zaproxy:2.17.1@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c
setting() { sed -n "s/^$1=//p" "$settings" | tr -d '\r'; }
site=https://localhost:$(setting WEB_HTTPS_PORT)
compose() { docker compose -p venzini-zap --env-file "$settings" "$@"; }

# The operations of each part. /auth/logout is in none: it would end the session of the scan.
delay=600
case "$part" in
  pages) paths='^$' ;;
  account) paths='^/api/v1/(me|health|reference|users|stations)' ;;
  read) paths='^/api/v1/(network|forecasts|decisions|resources|trips)' ;;
  plans) paths='^/api/v1/plans/' ;;
  # Our limit is 10 logins a minute. Faster, ZAP compares an answer 401 with a 429 and sees an injection.
  login) paths='^/api/v1/auth/login$' delay=6300 ;;
  # Our limit is 6 new plans a minute.
  newplan) paths='^/api/v1/plans$' delay=10200 ;;
  *) echo "Unknown part: $part"; exit 1 ;;
esac

rm -rf "$out" && mkdir -p "$out" && chmod 777 "$out"
finish() {
  code=$?
  compose logs --no-color api web > "$out/stack.log" 2>&1 || true
  compose down --volumes > /dev/null 2>&1 || true
  exit "$code"
}
trap finish EXIT
compose up -d --build --wait --wait-timeout 300 web

# Swagger is off in production, so the OpenAPI document comes from a development start of the same image.
compose run -d --name zap-openapi -e NODE_ENV=development -e LOG_FILE_DIR= -p 127.0.0.1:3001:3000 api > /dev/null
for _ in $(seq 60); do curl -sf http://localhost:3001/api/docs-json -o "$out/openapi.json" && break; sleep 1; done
docker rm -f zap-openapi > /dev/null

ask() { # method, path, body, cookie
  curl -sk -X "$1" "$site/api/v1$2" -H 'Content-Type: application/json' -H 'X-Requested-With: venzini' \
    ${3:+--data "$3"} ${4:+-H "Cookie: vz_session=$4"} "${@:5}"
}
login() {
  ask POST /auth/login "{\"login\":\"$1\",\"password\":\"$(setting DEMO_PASSWORD)\"}" '' -D - -o /dev/null |
    sed -n 's/^[Ss]et-[Cc]ookie: vz_session=\([^;]*\).*/\1/p' | tr -d '\r'
}
# A plan with real IDs, so that the attacks on /plans/... reach the code behind them.
manager=$(login sara.m)
echo "::add-mask::$manager"
ask POST /plans '{"delivery_day":"2026-11-03"}' "$manager" > "$out/plan.json"

# An account for this scan alone, in this throwaway database: it has its own rate limit and session.
session=
if [ "$role" != nobody ]; then
  compose exec -T db psql -q -U venzini_owner -d venzini -c "INSERT INTO app_user (full_name, login, password_hash, role)
    SELECT 'Scan', 'zap.scan', password_hash, role FROM app_user WHERE role = '$role' LIMIT 1"
  session=$(login zap.scan)
  [ -n "$session" ] || { echo "The login failed."; exit 1; }
  echo "::add-mask::$session"
fi

PATHS=$paths DELAY=$delay SESSION=$session SITE=$site PART=$part MINUTES=${ZAP_MINUTES:-40} \
  node .zap/full-plan.mjs "$out"
code=0
docker run --rm --network host -v "$out:/zap/wrk:rw" "$zap" zap.sh -cmd -autorun /zap/wrk/plan.yaml \
  > "$out/zap.log" 2>&1 || code=$?
tail -40 "$out/zap.log"
# The file with the session of the scan is not kept.
rm -f "$out/plan.yaml"
# 1: a job of the plan failed; 2: only warnings.
[ "$code" != 1 ] && [ -f "$out/report.json" ] || { echo "ZAP did not finish (code $code)."; exit 1; }

{
  echo "Session at the end: $([ -z "$session" ] && echo none || ask GET /me '' "$session" -o /dev/null -w '%{http_code}')"
  echo "Health at the end: $(ask GET /health '' '' -o /dev/null -w '%{http_code}')"
  echo "Answers of nginx, by status:"
  compose logs --no-color --no-log-prefix web | sed -nE 's/^.*" ([0-9]{3}) [0-9]+ [0-9.]+$/\1/p' | sort | uniq -c
  echo "Answers 5xx, by address:"
  compose logs --no-color --no-log-prefix web | sed -nE 's/^.*"([A-Z]+ [^"]*)" (5[0-9]{2}) .*$/\2 \1/p' | sort | uniq -c | sort -rn | head -20
} | tee "$out/end.txt"
node .zap/full-report.mjs "$out"
# A scan whose session ended has attacked only the login page.
if [ -n "$session" ] && ! grep -q '^Session at the end: 200' "$out/end.txt"; then
  echo "The session ended during the scan."
  exit 1
fi
