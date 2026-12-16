#!/usr/bin/env bash
# E12: Backup & restore verification on disposable integration stack.
set -euo pipefail

COMPOSE_FILE="${COMPOSE_FILE:-deploy/docker/compose.integration.yaml}"
PROJECT="${COMPOSE_PROJECT_NAME:-aniver-integration}"
OUT_DIR="${1:-/tmp/aniver-e12-backup}"
GATEWAY_URL="${ANIVER_E2E_URL:-http://127.0.0.1:8080}"

mkdir -p "$OUT_DIR"
echo "=== E12: Capturing pre-backup state ==="
BEFORE_COUNT=$(docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T postgres \
  psql -U aniver -d aniver -tAc "SELECT COUNT(*) FROM media WHERE published_sequence IS NOT NULL;")
echo "Published media before backup: $BEFORE_COUNT"
if [ "${BEFORE_COUNT:-0}" -lt 1 ]; then
  echo "ERROR: Expected >= 1 published media before backup test" >&2
  exit 1
fi

echo "=== E12: Creating PostgreSQL + media backup with SHA-256 checksums ==="
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump -U aniver -d aniver --format=custom --no-owner > "$OUT_DIR/aniver.dump"

docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T api \
  tar -C /var/aniver-media -cf - originals variants > "$OUT_DIR/media.tar"

(cd "$OUT_DIR" && sha256sum aniver.dump media.tar > SHA256SUMS)
(cd "$OUT_DIR" && sha256sum -c SHA256SUMS)

echo "=== E12: Simulating data loss on disposable stack ==="
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T postgres \
  psql -U aniver -d aniver -c "TRUNCATE TABLE media_change_log, media_variants, media_editorial, media RESTART IDENTITY CASCADE;"
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T api \
  sh -c "rm -rf /var/aniver-media/originals/* /var/aniver-media/variants/*"

ZERO_COUNT=$(docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T postgres \
  psql -U aniver -d aniver -tAc "SELECT COUNT(*) FROM media;")
if [ "$ZERO_COUNT" != "0" ]; then
  echo "ERROR: Expected 0 media after simulated wipe, got $ZERO_COUNT" >&2
  exit 1
fi

echo "=== E12: Restoring PostgreSQL + media backup ==="
cat "$OUT_DIR/aniver.dump" | docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T postgres \
  pg_restore -U aniver -d aniver --clean --if-exists --no-owner

cat "$OUT_DIR/media.tar" | docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T api \
  tar -C /var/aniver-media -xf -

AFTER_COUNT=$(docker compose -p "$PROJECT" -f "$COMPOSE_FILE" exec -T postgres \
  psql -U aniver -d aniver -tAc "SELECT COUNT(*) FROM media WHERE published_sequence IS NOT NULL;")
echo "Published media after restore: $AFTER_COUNT"
if [ "$AFTER_COUNT" != "$BEFORE_COUNT" ]; then
  echo "ERROR: Count mismatch after restore ($AFTER_COUNT != $BEFORE_COUNT)" >&2
  exit 1
fi

echo "=== E12: Verifying HTTP variant delivery after restore ==="
FIRST_URL=$(curl -fsS "$GATEWAY_URL/api/public/gallery/media?limit=1" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['items'][0]['src'])")
HTTP_CODE=$(curl -sS -o /dev/null -w "%{http_code}" "${GATEWAY_URL}${FIRST_URL}")
if [ "$HTTP_CODE" != "200" ]; then
  echo "ERROR: Restored variant $FIRST_URL returned HTTP $HTTP_CODE" >&2
  exit 1
fi

cat > "$OUT_DIR/e12-result.json" <<EOF
{
  "gate": "E12",
  "status": "PASS",
  "published_before": ${BEFORE_COUNT},
  "published_after": ${AFTER_COUNT},
  "restored_variant_http": ${HTTP_CODE},
  "checksum_verified": true
}
EOF
echo "E12 PASS: backup, checksum, wipe, restore, and HTTP delivery verified."
