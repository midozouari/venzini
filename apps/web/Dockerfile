# Venzini web images (SDD 5.2.1, Appendix B). Build from the repo root; two targets:
#   docker build -f apps/web/Dockerfile --target cert .   one-shot: makes the local HTTPS certificate
#   docker build -f apps/web/Dockerfile --target web .    nginx: the pages, and /api passed to the API
# What may enter the build is listed in apps/web/Dockerfile.dockerignore.

# ---- build: the real product (VITE_USE_MOCKS=false, apps/web/.env.production) ----
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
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
FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS cert
RUN apk add --no-cache openssl
COPY docker/web/make-cert.sh /make-cert.sh
# 101 is the nginx user of the web image: only it can read the key.
RUN mkdir /certs && chown 101:101 /certs
USER 101:101
CMD ["sh", "/make-cert.sh"]

# ---- web: nginx and the built pages, nothing else ----
FROM nginx:1.31.0-alpine-slim@sha256:241b0d0fe06250e026e7a35a008d022c9a1d3bec19442d65cc33b84d0b5dd64d AS web
RUN rm -rf /usr/share/nginx/html /etc/nginx/conf.d /docker-entrypoint.d /docker-entrypoint.sh
COPY docker/web/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
USER nginx
EXPOSE 8080 8443
ENTRYPOINT []
CMD ["nginx", "-g", "daemon off;"]
