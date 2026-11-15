#!/usr/bin/env bash
set -euo pipefail

S3_ENDPOINT="${S3_ENDPOINT:-https://s3.home.alexkander.dev}"
S3_BUCKET="${S3_BUCKET:-eclipse-weather.alexkander.dev}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-garage}"

: "${AWS_ACCESS_KEY_ID:?AWS_ACCESS_KEY_ID is required}"
: "${AWS_SECRET_ACCESS_KEY:?AWS_SECRET_ACCESS_KEY is required}"

cd "$(dirname "$0")/.."

if [[ -z "${CI:-}" ]]; then
  if [[ -n "$(git status --porcelain)" ]]; then
    echo "Refusing to deploy: the working tree is not clean." >&2
    exit 1
  fi
  git fetch --quiet origin main
  if [[ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]]; then
    echo "Refusing to deploy: HEAD is not origin/main." >&2
    exit 1
  fi
fi

npm run build

s3() {
  aws --endpoint-url "$S3_ENDPOINT" s3 "$@"
}

s3 sync dist/assets "s3://$S3_BUCKET/assets" --cache-control "public, max-age=31536000, immutable"
s3 sync dist "s3://$S3_BUCKET/" --exclude "assets/*"
s3 sync dist "s3://$S3_BUCKET/" --delete

echo "Deployed $(git rev-parse --short "${GITHUB_SHA:-HEAD}") to s3://$S3_BUCKET"
