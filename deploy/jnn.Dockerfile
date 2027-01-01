# syntax=docker/dockerfile:1
#
# JNN Workforce Solutions (JNN-R) API. A SEPARATE product image from the OpennJob API, built the
# same way: full toolchain to compile, production dependencies only to run, as a non-root user.
#
#   docker build -f deploy/jnn.Dockerfile -t jnn-api .
#   docker run --rm -p 8080:8080 -e JNN_R_ENABLED=true -e JNN_R_REALM=sandbox -e JNN_R_DEMO=true jnn-api
#
# It ships FLAGGED OFF and sandbox-only: JNN_R_REALM=live is refused at start-up (no verified shared
# identity issuer yet). JNN-R never persists to Postgres here — it is in-memory; a restart clears it.

ARG NODE_VERSION=22

# ---- build: compile @jnn/core and @jnn/api -----------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
# Manifests first, so the dependency layer is reused until a package.json changes. All workspace
# manifests are needed because npm ci resolves the whole workspace graph from the one lockfile.
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/jnn-core/package.json packages/jnn-core/
COPY apps/api/package.json apps/api/
COPY apps/jnn-api/package.json apps/jnn-api/
COPY apps/extension/package.json apps/extension/
COPY apps/web/package.json apps/web/
COPY apps/jnn-web/package.json apps/jnn-web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/jnn-core packages/jnn-core
COPY apps/jnn-api apps/jnn-api
RUN npm run build -w @jnn/core && npm run build -w @jnn/api

# ---- deps: production dependencies of the JNN-R API only ----------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/jnn-core/package.json packages/jnn-core/
COPY apps/api/package.json apps/api/
COPY apps/jnn-api/package.json apps/jnn-api/
COPY apps/extension/package.json apps/extension/
COPY apps/web/package.json apps/web/
COPY apps/jnn-web/package.json apps/jnn-web/
RUN npm ci --omit=dev --no-audit --no-fund -w @jnn/core -w @jnn/api

# ---- runtime -----------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/package.json package.json
COPY --from=build /app/packages/jnn-core/package.json packages/jnn-core/package.json
COPY --from=build /app/packages/jnn-core/dist packages/jnn-core/dist
COPY --from=build /app/apps/jnn-api/package.json apps/jnn-api/package.json
COPY --from=build /app/apps/jnn-api/dist apps/jnn-api/dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/jnn-api/dist/main.js"]
