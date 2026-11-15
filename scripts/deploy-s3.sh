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

s3api() {
  aws --endpoint-url "$S3_ENDPOINT" s3api "$@"
}

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

s3 sync dist/assets "s3://$S3_BUCKET/assets" --cache-control "public, max-age=31536000, immutable"
s3 sync dist "s3://$S3_BUCKET/" --exclude "assets/*"

s3api list-objects-v2 --bucket "$S3_BUCKET" --query 'Contents[].Key' --output json > "$work/remote-keys.json"

node - "$work/remote-keys.json" dist "$work" <<'NODE' > "$work/stale-keys.txt"
const fs = require('node:fs');
const path = require('node:path');
const [keysFile, distDir, outDir] = process.argv.slice(2);
const remote = JSON.parse(fs.readFileSync(keysFile, 'utf8')) ?? [];
const local = new Set();
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else local.add(path.relative(distDir, full).split(path.sep).join('/'));
  }
};
walk(distDir);
const stale = remote.filter((key) => !local.has(key));
for (let start = 0; start < stale.length; start += 1000) {
  const batch = stale.slice(start, start + 1000).map((Key) => ({ Key }));
  const name = `delete-${String(start / 1000).padStart(4, '0')}.json`;
  fs.writeFileSync(path.join(outDir, name), JSON.stringify({ Objects: batch, Quiet: true }));
}
for (const key of stale) console.log(key);
NODE

if [[ -s "$work/stale-keys.txt" ]]; then
  echo "Deleting $(wc -l < "$work/stale-keys.txt") stale object(s):"
  sed 's/^/  /' "$work/stale-keys.txt"
  for batch in "$work"/delete-*.json; do
    errors="$(s3api delete-objects --bucket "$S3_BUCKET" --delete "file://$batch" --query 'Errors[].[Key, Code, Message]' --output text)"
    if [[ -n "$errors" && "$errors" != "None" ]]; then
      echo "Some deletions failed:" >&2
      echo "$errors" >&2
      exit 1
    fi
  done
else
  echo "No stale objects to delete."
fi

echo "Deployed $(git rev-parse --short "${GITHUB_SHA:-HEAD}") to s3://$S3_BUCKET"
