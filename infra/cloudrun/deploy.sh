#!/bin/bash
# Online deployment on Google Cloud Run (specs/v7) — NOT run by Claude Code: Jean-Bryce runs it.
#
# What it deploys (every service scales to zero without traffic):
#   web, core-api, worker, agents, mcp-server, ingest, audio-classifier
# What it expects to exist (created once by hand, see README.md "Online deployment"):
#   - an Artifact Registry repository                     $REGION-docker.pkg.dev/$PROJECT/audion
#   - Cloud SQL Postgres + Memorystore Redis (private IP) + a Serverless VPC connector $VPC_CONNECTOR
#   - a GCS bucket with the recordings, reached through the S3 interoperability API
#     (HMAC keys): same S3 code as Garage, configuration only
#   - Secret Manager secrets: audion-env (the whole .env of the online demo)
#
# Online rules (cost caps): no live radio, cached transcripts only, daily run quota.
#
# Usage: PROJECT=my-project REGION=europe-west1 VPC_CONNECTOR=audion-vpc ./infra/cloudrun/deploy.sh
set -euo pipefail

: "${PROJECT:?set PROJECT}"
: "${REGION:=europe-west1}"
: "${VPC_CONNECTOR:?set VPC_CONNECTOR}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REPO="$REGION-docker.pkg.dev/$PROJECT/audion"
TAG="$(git -C "$ROOT" rev-parse --short HEAD)"

# Online defaults on top of the secret .env (the secret wins for everything else).
ONLINE_ENV="DISABLE_LIVE=true,TRANSCRIPTION_CACHE_ONLY=true,DAILY_RUN_QUOTA=${DAILY_RUN_QUOTA:-20},DAILY_COUNTER_AD_QUOTA=${DAILY_COUNTER_AD_QUOTA:-20},DAILY_CHAT_QUOTA=${DAILY_CHAT_QUOTA:-100},SPEECH_PROVIDER=google"

build() { # build <name> <context>
  gcloud builds submit "$ROOT/$2" --project "$PROJECT" --tag "$REPO/$1:$TAG"
}

deploy() { # deploy <service> <image> [extra gcloud args…]
  local svc=$1 image=$2; shift 2
  gcloud run deploy "audion-$svc" --project "$PROJECT" --region "$REGION" \
    --image "$REPO/$image:$TAG" --min-instances 0 --max-instances 2 \
    --vpc-connector "$VPC_CONNECTOR" \
    --set-secrets "/secrets/env=audion-env:latest" \
    --set-env-vars "$ONLINE_ENV" "$@"
}

url() { gcloud run services describe "audion-$1" --project "$PROJECT" --region "$REGION" --format 'value(status.url)'; }

build core-api apps/core-api
build agents apps/agents
build web apps/web
build mcp-server apps/mcp-server
build ingest apps/ingest
build audio-classifier apps/audio-classifier

# Database migrations: a one-off job with the core-api image.
gcloud run jobs deploy audion-migrate --project "$PROJECT" --region "$REGION" \
  --image "$REPO/core-api:$TAG" --vpc-connector "$VPC_CONNECTOR" \
  --set-secrets "/secrets/env=audion-env:latest" --command npx --args prisma,migrate,deploy
gcloud run jobs execute audion-migrate --project "$PROJECT" --region "$REGION" --wait

deploy audio-classifier audio-classifier --memory 2Gi --cpu 2 --no-allow-unauthenticated
deploy mcp-server mcp-server --no-allow-unauthenticated
deploy agents agents --memory 1Gi --no-allow-unauthenticated
deploy core-api core-api --memory 1Gi --allow-unauthenticated \
  --update-env-vars "AGENTS_URL=$(url agents),INGEST_URL=pending"
deploy ingest ingest --memory 1Gi --no-allow-unauthenticated \
  --update-env-vars "CORE_API_URL=$(url core-api),CLASSIFIER_URL=$(url audio-classifier)"
gcloud run services update audion-core-api --project "$PROJECT" --region "$REGION" \
  --update-env-vars "INGEST_URL=$(url ingest)"
# The worker has no HTTP server: always-allocated CPU, one instance, same image.
deploy worker core-api --command node --args dist/worker.js --no-cpu-throttling --min-instances 0 --max-instances 1 --no-allow-unauthenticated
deploy web web --allow-unauthenticated --update-env-vars "CORE_API_URL=$(url core-api)"

echo "Online demo: $(url web)"
