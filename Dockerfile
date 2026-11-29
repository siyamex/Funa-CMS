# syntax=docker/dockerfile:1
#
# The API server (with the admin) and the website, as two images from one file:
#
#   docker build --target server -t funa-cms-server .
#   docker build --target site -t funa-cms-site .
#
# or both at once with `docker compose up`, using compose.yaml beside this file.

ARG BUN_VERSION=1.3

# Everything installed, to build the admin and the website.
FROM oven/bun:${BUN_VERSION} AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
RUN bun run --filter @funa-cms/admin build \
 && ASTRO_TELEMETRY_DISABLED=1 bun run --filter @funa-cms/site build

# Only what runs in production: no test tools, no Wrangler, no Miniflare.
FROM oven/bun:${BUN_VERSION} AS runtime-deps
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --production

FROM oven/bun:${BUN_VERSION}-slim AS base
WORKDIR /app
ENV NODE_ENV=production
COPY --from=runtime-deps --chown=bun:bun /app /app
COPY --from=build --chown=bun:bun /app/apps/admin/dist /app/apps/admin/dist
COPY --from=build --chown=bun:bun /app/apps/site/dist /app/apps/site/dist

# The API, the admin, uploads, feeds and sitemaps. Its database and uploads live in /data, a volume, so
# they outlive the container. Migrations run when it starts.
FROM base AS server
RUN mkdir -p /data/media && chown -R bun:bun /data
USER bun
ENV HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_URL=file:/data/site.db \
    MEDIA_DIR=/data/media \
    ADMIN_DIR=/app/apps/admin/dist/admin
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:3000/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "apps/server/src/platform/bun.ts"]

# The public website. It asks the API at API_URL for every page, so it holds nothing of its own.
FROM base AS site
USER bun
ENV HOST=0.0.0.0 \
    PORT=4321 \
    ASTRO_TELEMETRY_DISABLED=1
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:4321/').then((r) => process.exit(r.status < 500 ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "apps/site/dist/server/entry.mjs"]
