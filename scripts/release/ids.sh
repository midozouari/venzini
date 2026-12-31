#!/usr/bin/env bash
# The IDs of the 4 images of a version, on one line. Two equal lines = the same images, byte for byte.
#   scripts/release/ids.sh 1.0.0
set -euo pipefail
line=
for name in venzini-web venzini-api venzini-api-migrate venzini-cert; do
  id=$(docker image inspect --format '{{.Id}}' "ghcr.io/midozouari/$name:$1")
  line="$line$name=$id "
done
echo "${line% }"
