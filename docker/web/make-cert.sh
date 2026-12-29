#!/bin/sh
# One-shot "cert" container (P8-T3): a home-made HTTPS certificate for https://localhost:8443. It is made
# on this computer, into the volume venzini-certs, and made again when it ends in less than 30 days. It is
# never in Git and never in an image.
set -eu
cd /certs

if [ -s key.pem ] && openssl x509 -in cert.pem -noout -checkend 2592000 >/dev/null 2>&1; then
  echo "cert: the certificate is still good"
  exit 0
fi

umask 077
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 365 \
  -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
  -addext "basicConstraints=critical,CA:FALSE" \
  -addext "keyUsage=critical,digitalSignature" \
  -addext "extendedKeyUsage=serverAuth" \
  -keyout key.new -out cert.new 2>/dev/null
mv key.new key.pem
mv cert.new cert.pem
echo "cert: a new certificate for localhost is ready"
