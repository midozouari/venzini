# Venzini web images (SDD 5.2.1, Appendix B). Build from the repo root; two targets:
#   docker build -f apps/web/Dockerfile --target cert .   one-shot: makes the local HTTPS certificate
#   docker build -f apps/web/Dockerfile --target web .    nginx: the pages, and /api passed to the API
# What may enter the build is listed in apps/web/Dockerfile.dockerignore.

# ---- build: the real product (VITE_USE_MOCKS=false, apps/web/.env.production) ----
FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS build
RUN npm install -g pnpm@12.30.1
WORKDIR /repo

# Manifests first, so the dependency layer is reused while only source files change.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/sample-data/package.json packages/sample-data/
COPY packages/config/package.json packages/config/
COPY e2e/package.json e2e/
COPY scripts/demo-video/package.json scripts/demo-video/
RUN pnpm install --frozen-lockfile --filter "@venzini/web..."

COPY packages packages
COPY apps/web apps/web
# The build's own manifest is only for `pnpm size`. A source map would show the source code: none may be made.
RUN pnpm --filter @venzini/web build \
  && rm -rf apps/web/dist/.vite \
  && test -z "$(find apps/web/dist -name '*.map' -o -name 'mockServiceWorker.js')"

# ---- cert: a certificate for this computer, made at the first start into a volume, never in an image ----
FROM alpine:3.24.4@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS cert
RUN apk add --no-cache openssl
COPY docker/web/make-cert.sh /make-cert.sh
# 101 is the nginx user of the web image: only it can read the key.
RUN mkdir /certs && chown 101:101 /certs
USER 101:101
CMD ["sh", "/make-cert.sh"]

# ---- web: nginx and the built pages, nothing else ----
FROM nginx:1.30.9-alpine-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682 AS web
RUN rm -rf /usr/share/nginx/html /etc/nginx/conf.d /docker-entrypoint.d /docker-entrypoint.sh
COPY docker/web/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
USER nginx
EXPOSE 8080 8443
ENTRYPOINT []
CMD ["nginx", "-g", "daemon off;"]
