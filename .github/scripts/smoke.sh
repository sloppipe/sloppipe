#!/usr/bin/env bash
# Smoke test of a built SlopPipe image: a throwaway PostgreSQL and the app container started the
# way sloppipe/deploy/compose.yaml starts it (same environment keys, read-only checkout with only
# content/ writable, read-only root filesystem, no capabilities, the checkout owner's uid), then
# the container health check, the health endpoint, two pages and the applied migrations.
#
#   .github/scripts/smoke.sh IMAGE
#
# Run it from a checkout of this repository; a fresh clone of the checkout's HEAD is the content
# root. Everything it starts is removed at the end. Optional: SMOKE_PORT (loopback port, default
# 38230) and SMOKE_SUBNET (an explicit network subnet, for hosts whose Docker address pools are
# exhausted).
set -euo pipefail

image=${1:?usage: smoke.sh IMAGE}
repo=$(git rev-parse --show-toplevel)
port=${SMOKE_PORT:-38230}
origin="http://127.0.0.1:$port"
name="sloppipe-smoke-$$"
db="$name-db"
app="$name-app"
work=$(mktemp -d)
compose="$repo/sloppipe/deploy/compose.yaml"

cleanup() {
	status=$?
	if [ "$status" -ne 0 ]; then
		echo "--- app logs" >&2
		docker logs "$app" 2>&1 | tail -n 80 >&2 || true
		echo "--- database logs" >&2
		docker logs "$db" 2>&1 | tail -n 20 >&2 || true
	fi
	docker rm -f "$app" "$db" >/dev/null 2>&1 || true
	docker network rm "$name" >/dev/null 2>&1 || true
	rm -rf "$work"
	exit "$status"
}
trap cleanup EXIT

step() { printf '== %s\n' "$*"; }
fail() {
	printf 'FAIL %s\n' "$*" >&2
	exit 1
}

# The same PostgreSQL image the compose file pins.
pg_image=$(sed -n 's/^[[:space:]]*image:[[:space:]]*\(postgres:[^[:space:]]*\).*/\1/p' "$compose" | head -n 1)
[ -n "$pg_image" ] || fail "no postgres image in $compose"

step "content root: a fresh clone of $(git -C "$repo" rev-parse --short HEAD)"
git clone -q --no-local "$repo" "$work/repo"
mkdir -p "$work/repo/content" "$work/run"

step "network and database ($pg_image)"
if [ -n "${SMOKE_SUBNET:-}" ]; then
	docker network create --subnet "$SMOKE_SUBNET" "$name" >/dev/null
else
	docker network create "$name" >/dev/null
fi
password=$(openssl rand -hex 24)
docker run -d --name "$db" --network "$name" \
	-e POSTGRES_DB=sloppipe -e POSTGRES_USER=sloppipe -e POSTGRES_PASSWORD="$password" \
	--health-cmd "pg_isready -U sloppipe -d sloppipe" --health-interval 2s --health-retries 30 \
	"$pg_image" >/dev/null

wait_healthy() {
	local c=$1 limit=$2 waited=0 state
	while :; do
		state=$(docker inspect -f '{{.State.Health.Status}}' "$c" 2>/dev/null || echo gone)
		case "$state" in
		healthy) return 0 ;;
		unhealthy | gone) fail "$c is $state" ;;
		esac
		[ "$waited" -lt "$limit" ] || fail "$c not healthy after ${limit}s (last: $state)"
		sleep 2
		waited=$((waited + 2))
	done
}
wait_healthy "$db" 60

step "app ($image)"
docker run -d --name "$app" --network "$name" \
	--init --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
	--user "$(id -u):$(id -g)" \
	-e HOME=/tmp \
	-e DATABASE_URL="postgresql://sloppipe:$password@$db:5432/sloppipe" \
	-e BETTER_AUTH_SECRET="$(openssl rand -hex 32)" \
	-e SLOPPIPE_LAN_ORIGINS="$origin" \
	-e PUBLIC_BASE_URL= -e OIDC_DISCOVERY_URL= -e OIDC_CLIENT_ID= -e OIDC_CLIENT_SECRET= \
	-e CONTENT_ROOT=/content \
	-e COMMIT_REQUEST_DIR=/run/sloppipe \
	-e GAMETIME_STATE_DIR=/tmp/gametime-state \
	-v "$work/repo:/content:ro" \
	-v "$work/repo/content:/content/content" \
	-v "$work/run:/run/sloppipe" \
	-p "127.0.0.1:$port:3000" \
	"$image" >/dev/null
wait_healthy "$app" 120
echo "PASS container health check"

health=$(curl -fsS --max-time 10 "$origin/api/health") || fail "GET /api/health"
case "$health" in
*'"database":"ok"'*) echo "PASS /api/health $health" ;;
*) fail "/api/health answered $health" ;;
esac

# / redirects to the inbox; settings reads the database and the checkout.
for path in / /settings; do
	got=$(curl -sS -o "$work/page.html" -w '%{http_code} %{url_effective}' -L --max-time 20 "$origin$path") ||
		fail "GET $path"
	[ "${got%% *}" = 200 ] || fail "GET $path answered $got"
	grep -q '<title>SlopPipe' "$work/page.html" || fail "GET $path did not return an app page"
	echo "PASS GET $path -> ${got#* }"
done

want=$(python3 -c 'import json, sys; print(len(json.load(open(sys.argv[1]))["entries"]))' \
	"$repo/sloppipe/drizzle/meta/_journal.json")
got=$(docker exec "$db" psql -U sloppipe -d sloppipe -tAc 'select count(*) from drizzle.__drizzle_migrations')
[ "$got" = "$want" ] || fail "migrations applied: $got, expected $want"
echo "PASS migrations applied: $got of $want"

echo "smoke test passed: $image"
