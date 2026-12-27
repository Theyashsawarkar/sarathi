#!/usr/bin/env bash
# Every test, against a throwaway Postgres (never the real one): started here, gone at the end.
set -euo pipefail
name=sarathi-test-$$
trap 'docker rm -f "$name" >/dev/null 2>&1' EXIT
docker run -d --rm --name "$name" -e POSTGRES_PASSWORD=test -e POSTGRES_DB=sarathi_test -p 127.0.0.1::5432 pgvector/pgvector:0.8.1-pg17 >/dev/null
port=$(docker port "$name" 5432/tcp | head -1 | sed 's/.*://')
# it restarts once while it sets itself up: ready is when it answers over TCP
for _ in $(seq 60); do docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 0.5; done
for db in $(grep -rhoE 'sarathi_test_[a-z]+' apps/daemon/test | sort -u); do docker exec "$name" createdb -U postgres "$db"; done
export DATABASE_URL="postgres://postgres:test@127.0.0.1:$port/sarathi" SARATHI_TEST_DATABASE_URL="postgres://postgres:test@127.0.0.1:$port/sarathi_test"
pnpm --filter '!@sarathi/daemon' -r --if-present test
pnpm --filter @sarathi/daemon exec vitest run --no-file-parallelism
