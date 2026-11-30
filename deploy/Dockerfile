# Sārathi's server mode (phase 9): the daemon without the laptop's watchers,
# behind an HTTPS proxy, with tokens instead of the local-Host rule.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter "@sarathi/daemon..." --filter "@sarathi/web..." \
 && pnpm turbo run build --filter "@sarathi/daemon..." --filter "@sarathi/web"

FROM node:24-slim
WORKDIR /app
COPY --from=build /app /app
ENV SARATHI_SERVER=1 SARATHI_HOST=0.0.0.0 SARATHI_WATCH=off NODE_ENV=production
EXPOSE 4317
USER node
CMD ["node", "apps/daemon/dist/cli.js", "daemon"]
