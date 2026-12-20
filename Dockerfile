# syntax=docker/dockerfile:1
FROM node:25-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/evaluator/package.json packages/evaluator/
COPY packages/sdk/package.json packages/sdk/
COPY apps/server/package.json apps/server/
COPY apps/dashboard/package.json apps/dashboard/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN pnpm --filter @switchyard/evaluator build \
 && pnpm --filter @switchyard/server build \
 && pnpm --filter @switchyard/dashboard exec vite build \
 && pnpm --filter @switchyard/server --prod deploy --legacy /deploy \
 && cp -r apps/server/dist apps/server/prisma apps/server/prisma.config.ts /deploy/ \
 && cp -r apps/dashboard/dist /deploy/public

FROM node:25-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 DASHBOARD_DIR=/app/public
WORKDIR /app
COPY --from=build --chown=node:node /deploy ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:4000/readyz || exit 1
CMD ["node", "dist/main.js"]
