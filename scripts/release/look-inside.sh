#!/usr/bin/env bash
# Refuses an image that holds a settings file, a key, a certificate, private-data or ml/ (the training folder).
#   scripts/release/look-inside.sh IMAGE...
# It reads every layer, not only the final files: a file deleted by a later layer can still be downloaded.
set -euo pipefail

# What may be there, and why:
# - the public certificate authorities of Alpine and the public keys of its packages (no secret in them);
# - app/dist/forecast/engine/ml: the code that reads the model file. It is not the training folder. In api-migrate its
#   source folder is there too, but empty: a file inside it is refused.
allowed='^(etc/ssl/|etc/ssl1\.1/|etc/apk/keys/|usr/share/apk/keys/|usr/share/ca-certificates/|app/dist/forecast/engine/ml(/|$)|app/src/forecast/engine/ml/?$)'
refused='(^|/)\.env(\.[^/]*)?$|\.(pem|key|crt|cer|der|p12|pfx|jks|keystore)$|(^|/)id_(rsa|dsa|ecdsa|ed25519)$|(^|/)(private-data|ml)(/|$)'

found=0
for image in "$@"; do
  work=$(mktemp -d)
  docker save "$image" | tar -x -C "$work"
  mapfile -t layers < <(jq -r '.[].Layers[]' "$work/manifest.json" | tr -d '\r')
  [ "${#layers[@]}" -gt 0 ] || { echo "No layer found in $image"; exit 1; }
  files=0
  for layer in "${layers[@]}"; do
    names=$(tar -tf "$work/$layer" | sed 's|^\./||')
    files=$((files + $(wc -l <<<"$names")))
    bad=$(grep -E "$refused" <<<"$names" | grep -vE "$allowed" || true)
    # A key can also be inside a file with any name. A real key has a long line of characters after its first line.
    keys=$(tar -xOf "$work/$layer" | grep -aPzoc -- '-----BEGIN [A-Z ]*PRIVATE KEY-----\r?\n[A-Za-z0-9+/=]{40,}' || true)
    if [ -n "$bad" ]; then echo "REFUSED in $image:"; echo "$bad"; found=1; fi
    if [ "${keys:-0}" != 0 ]; then echo "REFUSED in $image: a private key inside a file (layer $layer)"; found=1; fi
  done
  echo "$image: ${#layers[@]} layers, $files files and folders read"
  rm -rf "$work"
done
exit "$found"
