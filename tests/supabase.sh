#!/usr/bin/env bash
# A Supabase of our own on this computer, from nothing, for tests/accounts.test.cjs. Needs Docker and
# Node. Everything in it is thrown away each time; the real project is never spoken to.
#
#   tests/supabase.sh              up, where new addresses have to be confirmed by mail
#   tests/supabase.sh --no-confirm up, where signing up signs in at once
#   tests/supabase.sh down         takes it away
#
# Sign-in is at :9999, records at :3001, images at :5000, Postgres at :5432. A second sign-in at :9998
# does the opposite of the first about confirming, so that the tests can have both. Mail goes to :2525,
# where the tests listen. The site is expected at http://localhost:8787, which passes on
# /auth/v1, /rest/v1 and /storage/v1.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SITE=http://localhost:8787
SECRET=super-secret-jwt-token-with-at-least-32-characters # only for here; the tests know it too
NAMES=(db auth auth-other rest storage)
AT_ONCE=false
OTHER=true

case "${1-}" in
  '') ;;
  --no-confirm) AT_ONCE=true; OTHER=false ;;
  down) docker rm -fv "${NAMES[@]}" >/dev/null 2>&1 || true; exit 0 ;;
  *) sed -n '2,13s/^# \{0,1\}//p' "$0"; exit 1 ;;
esac

key() { # a key for a role, as Supabase makes them
  node -e '
    const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const [secret, role] = process.argv.slice(1);
    const text = `${part({ alg: "HS256", typ: "JWT" })}.${part({ role, iss: "supabase", iat: 1700000000, exp: 2200000000 })}`;
    console.log(`${text}.${require("node:crypto").createHmac("sha256", secret).update(text).digest("base64url")}`);
  ' "$SECRET" "$1"
}
sql() { # sql <user> [psql options]
  local user=$1; shift
  docker exec -i -e PGPASSWORD=postgres db psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$user" -d postgres "$@"
}
wait_for() { # wait_for <what> <command...>
  local what=$1; shift
  for _ in $(seq 90); do "$@" >/dev/null 2>&1 && return; sleep 1; done
  echo "$what did not start. See: docker logs ${what}" >&2
  exit 1
}
answers() { curl -fsS --noproxy localhost,127.0.0.1 "$1"; }

docker rm -fv "${NAMES[@]}" >/dev/null 2>&1 || true

docker run -d --name db --network host \
  -e POSTGRES_PASSWORD=postgres -e JWT_SECRET="$SECRET" -e JWT_EXP=3600 \
  supabase/postgres:17.6.1.054 >/dev/null
# It restarts once while it is being set up; only after that does it listen on the network.
wait_for db sql supabase_admin -c 'select 1'
sleep 3
wait_for db sql supabase_admin -c 'select 1'
sql supabase_admin -c "alter user supabase_auth_admin password 'postgres';
  alter user authenticator password 'postgres'; alter user supabase_storage_admin password 'postgres'"

sign_in() { # sign_in <name> <port> <sign in at once?>
  local paths=() kind
  for kind in CONFIRMATION RECOVERY INVITE EMAIL_CHANGE; do
    paths+=(-e "GOTRUE_MAILER_URLPATHS_$kind=/auth/v1/verify")
  done
  docker run -d --name "$1" --network host \
    -e GOTRUE_API_HOST=127.0.0.1 -e GOTRUE_API_PORT="$2" -e API_EXTERNAL_URL="$SITE/auth/v1" \
    -e GOTRUE_DB_DRIVER=postgres \
    -e GOTRUE_DB_DATABASE_URL='postgres://supabase_auth_admin:postgres@127.0.0.1:5432/postgres?sslmode=disable' \
    -e GOTRUE_SITE_URL="$SITE" -e GOTRUE_URI_ALLOW_LIST="$SITE/**" \
    -e GOTRUE_JWT_SECRET="$SECRET" -e GOTRUE_JWT_EXP=3600 -e GOTRUE_JWT_AUD=authenticated \
    -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_JWT_ADMIN_ROLES=service_role \
    -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM="$3" \
    -e GOTRUE_SMTP_HOST=127.0.0.1 -e GOTRUE_SMTP_PORT=2525 -e GOTRUE_SMTP_ADMIN_EMAIL=a@example.com \
    -e GOTRUE_SMTP_MAX_FREQUENCY=1s -e GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 \
    "${paths[@]}" supabase/gotrue:v2.180.0 >/dev/null
  wait_for "$1" answers "http://localhost:$2/health"
}
sign_in auth 9999 "$AT_ONCE" # one after the other: each brings the tables up to date
sign_in auth-other 9998 "$OTHER"

docker run -d --name storage --network host \
  -e SERVER_PORT=5000 -e ANON_KEY="$(key anon)" -e SERVICE_KEY="$(key service_role)" \
  -e PGRST_JWT_SECRET="$SECRET" -e AUTH_JWT_SECRET="$SECRET" \
  -e DATABASE_URL=postgres://supabase_storage_admin:postgres@127.0.0.1:5432/postgres \
  -e FILE_SIZE_LIMIT=52428800 -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/tmp/st \
  -e TENANT_ID=stub -e REGION=stub -e GLOBAL_S3_BUCKET=stub -e ENABLE_IMAGE_TRANSFORMATION=false \
  supabase/storage-api:v1.29.0 >/dev/null
wait_for storage answers http://localhost:5000/status

sql postgres < "$ROOT/supabase/schema.sql"
for _ in 1 2; do sql postgres < "$ROOT/supabase/limits.sql"; done # twice has to do no harm

docker run -d --name rest --network host \
  -e PGRST_SERVER_PORT=3001 -e PGRST_DB_URI=postgres://authenticator:postgres@127.0.0.1:5432/postgres \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SECRET" \
  postgrest/postgrest:v13.0.7 >/dev/null
wait_for rest answers http://localhost:3001/

echo 'Up. Now: node tests/accounts.test.cjs'
