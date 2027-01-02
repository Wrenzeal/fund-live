#!/bin/sh
# Separate short-lived cluster. This must never use compose's ledger or the host network.
set -eu
: "${RC_IMAGE:?Set RC_IMAGE to the local preview image digest}"
cd "$(dirname "$0")"
name="fundlive-rc31-test-$$"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
container=$(docker run -d --rm --pull never --name "$name" --network none --memory 384m --cpus 0.5 \
  --tmpfs /var/lib/postgresql/data:rw,size=192m -e POSTGRES_PASSWORD "$RC_IMAGE" -p 15439)
trap 'docker stop -t 3 "$container" >/dev/null' EXIT
for i in $(seq 1 40); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -p 15439 -U postgres >/dev/null; then break; fi
  sleep 1
done
export PGPASSWORD="$POSTGRES_PASSWORD"
docker run --rm --pull never --network "container:$container" --read-only --user 65534:65534 \
  --cap-drop ALL --security-opt no-new-privileges:true --memory 320m --cpus 0.5 \
  -v "$PWD/service.test:/test:ro" -v "$PWD/disclosures:/docs/contracts/fund-disclosures:ro" \
  -e TZ=UTC -e FUNDLIVE_QUALITY_TEST_PORT=15439 -e PGPASSWORD --entrypoint /test "$RC_IMAGE" \
  -test.timeout=90s -test.v -test.run '^(TestQualityPostgres|TestAnalysisPostgres)$'
