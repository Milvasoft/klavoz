# Build from the monorepo root:
#   docker build -f packages/server/Dockerfile -t klavoz-server .
#   docker run -p 8787:8787 -e ANTHROPIC_API_KEY=... -v $PWD/klavoz.config.json:/app/klavoz.config.json klavoz-server
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @klavoz/protocol build && pnpm --filter @klavoz/server build

FROM node:22-alpine
ENV NODE_ENV=production KLAVOZ_PORT=8787
WORKDIR /app
COPY --from=build /repo/packages/server/package.json ./package.json
COPY --from=build /repo/packages/server/dist ./dist
COPY --from=build /repo/packages/protocol/package.json ./node_modules/@klavoz/protocol/package.json
COPY --from=build /repo/packages/protocol/dist ./node_modules/@klavoz/protocol/dist
# /app/data is the place for a volume (KLAVOZ_STORE_FILE=/app/data/klavoz.json).
RUN mkdir data && chown node:node /app data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${KLAVOZ_PORT}/health || exit 1
CMD ["node", "dist/cli.js", "--host", "0.0.0.0"]
