# Venzini API images (SDD 5.2.1, 5.11). Build from the repo root; two targets:
#   docker build -f apps/api/Dockerfile --target migrate .   one-shot migrations, then the seed if empty
#   docker build -f apps/api/Dockerfile --target api .       the API server
# Node 26, not the SDD's node:24: the project moved to Node 26 in P1-T1.

# ---- build: install the workspace, build contracts + Prisma client + API ----
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
# Node 26 no longer ships Corepack, so pnpm is installed with npm (same version as packageManager).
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
RUN pnpm install --frozen-lockfile --filter "@venzini/api..."

# Sources the API needs: itself, the contracts it imports and the shared TypeScript config, plus the
# sample-data generator, a devDependency used only by the seed (in the migrate image, not the api image).
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY packages/sample-data packages/sample-data
COPY apps/api apps/api
# Builds the contracts CommonJS bundle, generates the Prisma client, then compiles the API.
RUN pnpm --filter @venzini/api build

# ---- deploy-migrate: the API package with all its dependencies, including the Prisma CLI ----
# Of src, only the password hash settings stay: the seed imports them (prisma/seed-core.ts).
FROM build AS deploy-migrate
RUN pnpm --filter @venzini/api deploy --legacy /out \
  && find /out/src -type f ! -path /out/src/auth/password-hash-options.ts -delete \
  && rm -rf /out/dist /out/tsconfig*.json /out/nest-cli.json /out/Dockerfile /out/scripts

# ---- deploy-api: production dependencies only, Prisma's non-PostgreSQL engines removed ----
FROM build AS deploy-api
RUN pnpm --filter @venzini/api deploy --prod --legacy /out \
  && rm -rf /out/src /out/tsconfig*.json /out/nest-cli.json /out/Dockerfile /out/docker-migrate.sh \
     /out/prisma /out/prisma.config.ts /out/scripts
# pnpm also links optional peers found in the workspace (the Prisma CLI for @prisma/client, TypeScript):
# keep only what the API reaches through required dependencies.
RUN node apps/api/scripts/prune-unreachable.mjs /out
# The Prisma client ships its query compiler for five databases, in CommonJS and ES-module form, with
# source maps. The API is CommonJS on PostgreSQL: keep only those files (about 60 MB less).
RUN cd /out/node_modules/.pnpm \
  && for runtime in @prisma+client@*/node_modules/@prisma/client/runtime; do \
       find "$runtime" -type f \( -name '*cockroachdb*' -o -name '*mysql*' -o -name '*sqlite*' \
         -o -name '*sqlserver*' -o -name '*.mjs' -o -name '*.map' \) -delete; \
     done

# ---- migrate: one-shot container: prisma migrate deploy, then the seed of an empty database ----
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS migrate
# Prisma's migration engine needs OpenSSL on Alpine.
RUN apk add --no-cache openssl
WORKDIR /app
COPY --from=deploy-migrate --chown=node:node /out ./
USER node
CMD ["sh", "./docker-migrate.sh"]

# ---- api: Node, the deployed API, a non-root user ----
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deploy-api --chown=node:node /out ./
# The api-logs volume is mounted here; created owned by the node user so the volume inherits it.
RUN mkdir -p /app/logs && chown node:node /app/logs
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
