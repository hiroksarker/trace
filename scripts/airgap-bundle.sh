#!/usr/bin/env bash
# Builds one file with everything needed to install Trace where there is no internet:
# every container image (Postgres and the browser runner included), the Helm chart,
# a values file for your registry and the script that loads it all.
#
#   scripts/airgap-bundle.sh 0.2.0                 # pull the released images from ghcr.io
#   scripts/airgap-bundle.sh 0.2.0 --build         # build the images from this checkout first
#   scripts/airgap-bundle.sh 0.2.0 --local         # use images already tagged on this machine
#
# Writes trace-airgap-0.2.0.tar.gz in the current directory. Needs docker and helm.
set -euo pipefail

VERSION=${1:?usage: airgap-bundle.sh VERSION [--build | --local]}
BUILD=${2:-}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
REGISTRY=ghcr.io/hiroksarker
POSTGRES=docker.io/library/postgres:17-alpine
OUT=trace-airgap-$VERSION
PLATFORM=${PLATFORM:-linux/amd64}

need() { command -v "$1" >/dev/null || { echo "needs $1" >&2; exit 1; }; }
need docker; need helm

# Each line: image as the chart names it, then its path below a private registry.
IMAGES=()
for c in api web broker ingest notifier runner; do IMAGES+=("$REGISTRY/trace-$c:$VERSION trace-$c:$VERSION"); done
IMAGES+=("$POSTGRES library/postgres:17-alpine")

if [ "$BUILD" = --build ]; then
  echo "Building images $VERSION from $ROOT"
  docker build --platform "$PLATFORM" -t "$REGISTRY/trace-api:$VERSION" -f "$ROOT/apps/api/Dockerfile" "$ROOT"
  docker build --platform "$PLATFORM" -t "$REGISTRY/trace-web:$VERSION" -f "$ROOT/apps/web/Dockerfile" "$ROOT"
  docker build --platform "$PLATFORM" -t "$REGISTRY/trace-runner:$VERSION" -f "$ROOT/apps/runner/Dockerfile" "$ROOT"
  for s in broker ingest notifier; do
    docker build --platform "$PLATFORM" -t "$REGISTRY/trace-$s:$VERSION" --build-arg SERVICE=$s "$ROOT/services"
  done
  docker image inspect "$POSTGRES" >/dev/null 2>&1 || docker pull --platform "$PLATFORM" "$POSTGRES"
elif [ "$BUILD" = --local ]; then
  for line in "${IMAGES[@]}"; do docker image inspect "${line%% *}" >/dev/null; done
else
  for line in "${IMAGES[@]}"; do docker pull --platform "$PLATFORM" "${line%% *}"; done
fi

rm -rf "$OUT"; mkdir -p "$OUT"
printf '%s\n' "${IMAGES[@]}" > "$OUT/images.txt"
echo "Saving images"
docker save --platform "$PLATFORM" -o "$OUT/images.tar" $(cut -d' ' -f1 "$OUT/images.txt")
helm package "$ROOT/deploy/helm/trace" --version "$VERSION" --app-version "$VERSION" -d "$OUT" >/dev/null
cp "$ROOT/deploy/airgap/load.sh" "$ROOT/deploy/airgap/README.md" "$OUT/"
sed "s/__VERSION__/$VERSION/" "$ROOT/deploy/airgap/values-airgap.yaml" > "$OUT/values-airgap.yaml"
chmod +x "$OUT/load.sh"
(cd "$OUT" && sha256sum images.tar trace-*.tgz load.sh values-airgap.yaml images.txt > SHA256SUMS)
tar -czf "$OUT.tar.gz" "$OUT"
rm -rf "$OUT"
echo "Wrote $OUT.tar.gz ($(du -h "$OUT.tar.gz" | cut -f1))"
