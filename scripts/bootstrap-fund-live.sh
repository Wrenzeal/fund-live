#!/bin/bash
# Bootstrap only. Review this file before copying to the server. No SSH or GitHub credentials needed.
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin LC_ALL=C
if [[ $# -gt 1 || ( $# -eq 1 && $1 != --enable ) ]]; then
  echo 'Usage: sudo bash bootstrap-fund-live.sh [--enable]' >&2
  exit 2
fi
(( EUID == 0 )) || { echo 'Run as root.' >&2; exit 1; }
for cmd in curl tar gh sha256sum python3 systemctl; do
  command -v "$cmd" >/dev/null || { echo "Missing $cmd. See docs/backend-cicd.md." >&2; exit 1; }
done
repo=Wrenzeal/fund-live
commit=e373cbbdba58b2fa51730d1a372484150f33609b
release=50727796079
base="https://github.com/$repo/releases/download/backend-$release-$commit"
work=$(mktemp -d /var/tmp/fund-live-bootstrap.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
export HOME="$work" GH_CONFIG_DIR="$work/gh" GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1
unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN GH_HOST TAR_OPTIONS
for asset in fund-live-updater.tar.gz provenance.json; do
  curl -q --proto '=https' --proto-redir '=https' -fsSL --retry 2 --connect-timeout 12 --max-time 90 --max-filesize 2097152 "$base/$asset" -o "$asset"
done
sha256sum --check <<'SUMS'
180d5dc20dd80aab6823ea39017dcfb2740d02a1948b0770e521c65735b573c3  fund-live-updater.tar.gz
02a0dad043482e88a748de04bf8d6370020ea970a75932e90be83d5cbea73ba6  provenance.json
SUMS
gh attestation verify fund-live-updater.tar.gz --bundle provenance.json \
  --repo "$repo" --source-ref refs/heads/main --source-digest "$commit" \
  --signer-workflow "$repo/.github/workflows/backend-release.yml" \
  --deny-self-hosted-runners --predicate-type https://slsa.dev/provenance/v1
tar --no-same-owner -xzf fund-live-updater.tar.gz
bash ./install.sh "$@"
if [[ ${1:-} == --enable ]]; then
  systemctl is-enabled fund-live-updater.timer
  systemctl is-active fund-live-updater.timer
  systemctl list-timers fund-live-updater.timer --no-pager
fi
