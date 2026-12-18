# The build output is plain JavaScript (no native modules), so it is built once on the build
# machine's own platform and shared by every target platform: no emulated Bun for arm64.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5 AS build
WORKDIR /app
ENV NITRO_PRESET=node-server
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build \
  && bun build scripts/migrate.mjs --target=node --outfile=.output/migrate.mjs

FROM node:26.14.0-alpine AS runtime
# git: read-only history (log/show/diff); python3: the read-only ./gametime
# CLI (list/validate/plancheck/context). No SSH client, no keys, no credentials.
RUN apk add --no-cache git python3 \
  && rm -f /usr/bin/ssh /usr/bin/scp 2>/dev/null; true
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 PYTHONDONTWRITEBYTECODE=1 GIT_OPTIONAL_LOCKS=0
COPY --from=build --chown=node:node /app/.output ./.output
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY --chown=node:node scripts/start.mjs scripts/healthcheck.mjs ./scripts/
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD ["node", "scripts/healthcheck.mjs"]
CMD ["node", "scripts/start.mjs"]
