#!/usr/bin/env bash
# Builds the 4 images of a release, with their labels, under the names of docker-compose.release.yml.
#   scripts/release/build.sh 1.0.0
# The repository has no licence file, so there is no licence label: the label may only repeat what the repository says.
set -euo pipefail
cd "$(dirname "$0")/../.."
version=$1

# No extra attestation: one image is then one manifest, and its ID can be compared before and after the push.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1

build() { # name, Dockerfile, target
  docker build . --file "$2" --target "$3" \
    --label "org.opencontainers.image.title=$1" \
    --label "org.opencontainers.image.source=https://github.com/midozouari/venzini" \
    --label "org.opencontainers.image.version=$version" \
    --tag "ghcr.io/midozouari/$1:$version"
}
build venzini-api-migrate apps/api/Dockerfile migrate
build venzini-api apps/api/Dockerfile api
build venzini-cert apps/web/Dockerfile cert
build venzini-web apps/web/Dockerfile web
