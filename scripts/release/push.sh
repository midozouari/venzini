#!/usr/bin/env bash
# Pushes the 4 images already on this machine, never a new build, with the tags VERSION and latest, then reads them
# back from the registry: they must be the same images.
#   scripts/release/push.sh 1.0.0 ghcr.io/midozouari
set -euo pipefail
version=$1
registry=$2
names=(venzini-web venzini-api venzini-api-migrate venzini-cert)

# "latest" moves only after the 4 images of the version have arrived.
for tag in "$version" latest; do
  for name in "${names[@]}"; do
    docker tag "ghcr.io/midozouari/$name:$version" "$registry/$name:$tag"
    docker push --quiet "$registry/$name:$tag"
  done
done

for name in "${names[@]}"; do
  id=$(docker image inspect --format '{{.Id}}' "ghcr.io/midozouari/$name:$version")
  for tag in "$version" latest; do
    docker buildx imagetools inspect --raw "$registry/$name:$tag" >pushed.json
    # An image ID is the fingerprint of its manifest or of its settings, according to how Docker stores images.
    manifest="sha256:$(sha256sum <pushed.json | cut -d' ' -f1)"
    settings=$(jq -r '.config.digest' pushed.json | tr -d '\r')
    if [ "$id" != "$manifest" ] && [ "$id" != "$settings" ]; then
      echo "$registry/$name:$tag is not the image that was tested ($id)"
      exit 1
    fi
    echo "$registry/$name:$tag = $id"
  done
done
rm pushed.json
