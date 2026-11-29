# syntax=docker/dockerfile:1.7
# Build (na raiz do repositório):
#   docker buildx build --platform linux/arm64 -f apps/api/Dockerfile -t todocontrole-api:latest .

ARG NODE_IMAGE=node:24-bookworm-slim

# ---------- 1. build: deps do monorepo e bundle esbuild ----------
FROM ${NODE_IMAGE} AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
RUN npm ci --no-audit --no-fund
COPY packages/core packages/core
COPY apps/api apps/api
RUN npm run build -w @todocontrole/api

# ---------- 2. native: só o better-sqlite3 de produção, para a plataforma alvo ----------
FROM ${NODE_IMAGE} AS native
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /native
COPY --from=build /repo/node_modules/better-sqlite3/package.json /tmp/bsq.json
RUN BSQ_VERSION=$(node -p "require('/tmp/bsq.json').version") \
  && printf '{"name":"runtime","private":true,"allowScripts":{"better-sqlite3@%s":true}}' "$BSQ_VERSION" > package.json \
  && npm install --omit=dev --no-audit --no-fund "better-sqlite3@$BSQ_VERSION"

# ---------- 3. runtime ----------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=8095 \
    HOST=0.0.0.0 \
    DATABASE_PATH=/data/todocontrole.db \
    MIGRATIONS_DIR=/app/drizzle
WORKDIR /app
COPY --from=native --chown=node:node /native/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/api/build ./build
COPY --from=build --chown=node:node /repo/apps/api/drizzle ./drizzle
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8095
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "build/server.js"]
