#!/bin/sh
# Configures Garage on first start (idempotent): layout, access key, buckets.
# Uses the admin API v2. Variables: GARAGE_ADMIN_URL, GARAGE_ADMIN_TOKEN,
# S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, GARAGE_BUCKETS (space-separated).
set -eu

API="${GARAGE_ADMIN_URL:-http://garage:3903}"
call() { # call METHOD PATH [JSON]
  if [ $# -ge 3 ]; then
    curl -sf -X "$1" -H "Authorization: Bearer $GARAGE_ADMIN_TOKEN" -H 'Content-Type: application/json' "$API$2" -d "$3"
  else
    curl -sf -X "$1" -H "Authorization: Bearer $GARAGE_ADMIN_TOKEN" "$API$2"
  fi
}

echo "Waiting for Garage…"
i=0
until call GET /v2/GetClusterStatus >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -gt 60 ] && { echo "Garage admin API unreachable" >&2; exit 1; }
  sleep 1
done

status="$(call GET /v2/GetClusterStatus)"
if [ "$(echo "$status" | jq -r '.layoutVersion')" = "0" ]; then
  node="$(echo "$status" | jq -r '.nodes[0].id')"
  echo "Assigning layout to node ${node%"${node#????????????}"}…"
  call POST /v2/UpdateClusterLayout "{\"roles\":[{\"id\":\"$node\",\"zone\":\"dc1\",\"capacity\":100000000000,\"tags\":[]}]}" >/dev/null
  call POST /v2/ApplyClusterLayout '{"version":1}' >/dev/null
else
  echo "Layout already applied."
fi

if call GET "/v2/GetKeyInfo?id=$S3_ACCESS_KEY_ID" >/dev/null 2>&1; then
  echo "Access key already present."
else
  echo "Importing access key…"
  call POST /v2/ImportKey "{\"accessKeyId\":\"$S3_ACCESS_KEY_ID\",\"secretAccessKey\":\"$S3_SECRET_ACCESS_KEY\",\"name\":\"audion\"}" >/dev/null
fi

for bucket in ${GARAGE_BUCKETS:-recordings chunks uploads spots}; do
  info="$(call GET "/v2/GetBucketInfo?globalAlias=$bucket" 2>/dev/null || true)"
  if [ -z "$info" ]; then
    echo "Creating bucket $bucket…"
    info="$(call POST /v2/CreateBucket "{\"globalAlias\":\"$bucket\"}")"
  fi
  id="$(echo "$info" | jq -r '.id')"
  call POST /v2/AllowBucketKey "{\"bucketId\":\"$id\",\"accessKeyId\":\"$S3_ACCESS_KEY_ID\",\"permissions\":{\"read\":true,\"write\":true,\"owner\":true}}" >/dev/null
done
echo "Garage ready: buckets ${GARAGE_BUCKETS:-recordings chunks uploads spots}."
