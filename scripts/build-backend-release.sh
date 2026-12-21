#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
unset CDPATH TAR_OPTIONS

if [[ $# != 1 || -z ${1:-} ]]; then
  echo 'Usage: bash scripts/build-backend-release.sh DISTDIR' >&2
  exit 2
fi
if [[ ! ${GITHUB_SHA:-} =~ ^[0-9a-f]{40}$ ]]; then
  echo 'GITHUB_SHA must be a full lowercase commit SHA' >&2
  exit 2
fi
if [[ ! ${GITHUB_RUN_ID:-} =~ ^[0-9]+$ ]]; then
  echo 'GITHUB_RUN_ID must be a decimal run ID' >&2
  exit 2
fi

prefix=$(git rev-parse --show-prefix)
head=$(git rev-parse --verify 'HEAD^{commit}')
if [[ -n $prefix || $head != "$GITHUB_SHA" ]]; then
  echo 'Run from the repository root with HEAD at GITHUB_SHA' >&2
  exit 1
fi

schema_sum=$(git ls-tree -r "$GITHUB_SHA" -- internal/database scripts/sql | sha256sum)
built_at=$(date -u +'%Y-%m-%dT%H:%M:%SZ')
ldflags="-X main.buildCommit=$GITHUB_SHA -X main.builtAt=$built_at -X main.releaseID=$GITHUB_RUN_ID"

mkdir -p -- "$1"
dist=$(cd -- "$1/" && pwd -P)
stage=$(mktemp -d "$dist/.backend-release.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT

export GOOS=linux GOARCH=amd64 GOAMD64=v1 CGO_ENABLED=0
go build -mod=readonly -trimpath -ldflags "$ldflags" -o "$stage/fund-live-backend" ./cmd/server
go build -mod=readonly -trimpath -o "$stage/fund-live-crawler" ./cmd/crawler

cat > "$stage/manifest.json" <<EOF
{
  "commit": "$GITHUB_SHA",
  "release_id": "$GITHUB_RUN_ID",
  "built_at": "$built_at",
  "schema_sha256": "${schema_sum%% *}"
}
EOF

archive=fund-live-backend-linux-amd64.tar.gz
(
  cd "$stage"
  # Set Linux modes explicitly even when the build filesystem lacks execute bits.
  tar --owner=0 --group=0 --mode=0755 -cf release.tar -- fund-live-backend fund-live-crawler
  tar --owner=0 --group=0 --mode=0644 -rf release.tar -- manifest.json
  gzip -n -c release.tar > "$archive"
  sha256sum "$archive" > SHA256SUMS
)
mv -fT "$stage/$archive" "$dist/$archive"
mv -fT "$stage/SHA256SUMS" "$dist/SHA256SUMS"
