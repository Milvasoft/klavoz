# Build from the monorepo root:
#   docker build -f apps/cloud/Dockerfile -t klavoz-cloud .
#   docker run -p 8788:8788 -v klavoz-cloud-data:/app/data \
#     -e ANTHROPIC_API_KEY=... -e KLAVOZ_CLOUD_OPERATOR_TOKEN=... -e KLAVOZ_CLOUD_SECRET_KEY=... \
#     -e KLAVOZ_CLOUD_URL=https://cloud.example.com klavoz-cloud
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @klavoz/protocol build && pnpm --filter @klavoz/server build && pnpm --filter klavoz build && pnpm --filter @klavoz/cloud build
# A self-contained folder with only the production dependencies.
RUN pnpm --filter @klavoz/cloud deploy --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production KLAVOZ_PORT=8788 KLAVOZ_CLOUD_DATA=/app/data
WORKDIR /app
COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/cloud/dist ./dist
COPY --from=build /repo/apps/cloud/console ./console
# /app/data holds projects.json and each project's learned steps; mount a volume there and back it up.
RUN mkdir -p data && chown node:node /app data
USER node
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${KLAVOZ_PORT}/health || exit 1
CMD ["node", "dist/main.js"]
