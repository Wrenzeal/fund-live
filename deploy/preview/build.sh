#!/usr/bin/env bash
# Stage only committed source in a new directory. Never package credentials,
# sample files, test accounts or old release binaries from a working tree.
set -euo pipefail
if [[ $# != 2 || -n $(git rev-parse --show-prefix) || ! -d $2 || -e $1 ]]; then
  echo 'From repo root: bash deploy/preview/build.sh NEW_DIRECTORY VERIFIED_PDF_DIRECTORY' >&2
  exit 2
fi
umask 077
mkdir -- "$1"
out=$(cd "$1" && pwd -P)
pdf=$(cd "$2" && pwd -P)
sha=$(git rev-parse --verify 'HEAD^{commit}')
source_dir=$(mktemp -d)
trap 'rm -rf -- "$source_dir"' EXIT
git archive "$sha" -- go.mod go.sum internal cmd scripts/sql deploy/preview docs/contracts/fund-disclosures | tar -x -C "$source_dir"
cd "$source_dir"
go run -mod=readonly ./cmd/review-disclosures -pdf-dir "$pdf" -period 2026-09-30 -matrix 005827 009342 003095 003096 007639 029367 110022 >/dev/null
export GOOS=linux GOARCH=amd64 GOAMD64=v1 CGO_ENABLED=0
flags="-s -w -X main.buildCommit=$sha -X main.builtAt=$(date -u +'%Y-%m-%dT%H:%M:%SZ') -X main.releaseID=staging-${sha:0:7}"
go build -mod=readonly -trimpath -ldflags "$flags" -o "$out/api" ./cmd/server
go build -mod=readonly -trimpath -ldflags '-s -w' -o "$out/crawler" ./cmd/crawler
go build -mod=readonly -trimpath -ldflags '-s -w' -o "$out/check-accuracy" ./cmd/check-accuracy
go test -mod=readonly -c -trimpath -ldflags '-s -w' -o "$out/service.test" ./internal/service
cp scripts/sql/fundlive-schema.sql "$out/schema.sql"
cp deploy/preview/{compose.yaml,check-postgres.sh} "$out/"
mkdir "$out/disclosures"
cp docs/contracts/fund-disclosures/*.json "$out/disclosures/"
cd "$out"
printf '%s\n' "$sha" > REVISION
sha256sum api crawler check-accuracy service.test compose.yaml check-postgres.sh disclosures/*.json schema.sql REVISION > SHA256SUMS
printf 'Staging only: %s\n' "$sha"
